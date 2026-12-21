// Camera Matching: a RAW that looks like the JPEG the camera made of the same shot. Every RAW carries
// that JPEG, so for each photo Rembrandt compares its own plain rendering (Rembrandt Standard, no
// edits) with it and works out, in this order:
//   1. the framing: how the camera scaled and straightened the picture (its lens correction), as a
//      radial profile for the engine's lens stage;
//   2. the colour: a 3D table of corrections on the display colour (tone curve, saturation, hue and
//      picture style, whatever the camera did), LUT_N nodes a side;
//   3. the local brightness: a coarse grid over the picture and its brightness, for what no table can
//      say (Auto Lighting Optimizer, D-Lighting, DRO, vignetting correction).
//   4. the crispness: how much the camera sharpened, as boosts of fine and of broader detail.
// The FINAL shader applies 2 to 4; opticsLut (engine/src/pipeline.js) applies 1. Worked out when a
// photo opens (a fraction of a second) and kept in memory only. Nothing leaves the device.
// Copyright © 2026 the Rembrandt contributors. Licensed under the GNU GPL v3 or later (see LICENSE).
import { radialEval } from '../engine/src/pipeline.js';

export const cameraKey = (meta) => (meta?.make || meta?.model ? `${meta.make || ''} ${meta.model || ''}`.trim() : null);
export const LUT_N = 13, SHAPE = 0.45, SMOOTH = 0.001, GRID = [12, 8, 6], FIT_LONG = 240;
const NODES = LUT_N ** 3, CELLS = GRID[0] * GRID[1] * GRID[2];

const dec = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const enc = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const LIN = Float32Array.from({ length: 256 }, (_, i) => dec(i / 255));
// The same by table, for whole pictures (0…1).
const ENC = Float32Array.from({ length: 4098 }, (_, i) => enc((i / 4096) ** 2)), DEC = Float32Array.from({ length: 4098 }, (_, i) => dec(i / 4096));
const encFast = (c) => { const x = Math.sqrt(c < 0 ? 0 : c > 1 ? 1 : c) * 4096, i = x | 0; return ENC[i] + (ENC[i + 1] - ENC[i]) * (x - i); };
const decFast = (c) => { const x = (c < 0 ? 0 : c > 1 ? 1 : c) * 4096, i = x | 0; return DEC[i] + (DEC[i + 1] - DEC[i]) * (x - i); };
const luma = (a, i) => 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2];

// ------------------------------------------------------------------ sampling

// A picture as linear-light RGB floats. `src`: { data (RGBA 8-bit), w, h }.
function linear({ data, w, h }) {
  const d = new Float32Array(w * h * 3);
  for (let i = 0, k = 0; i < w * h * 4; i += 4) { d[k++] = LIN[data[i]]; d[k++] = LIN[data[i + 1]]; d[k++] = LIN[data[i + 2]]; }
  return { d, w, h };
}
// Halved until it is less than twice `long`, so bilinear samples of it don't alias.
function reduce(im, long) {
  while (Math.max(im.w, im.h) >= long * 2) {
    const w = im.w >> 1, h = im.h >> 1, d = new Float32Array(w * h * 3), W = im.w * 3, s = im.d;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
      const i = (y * 2 * im.w + x * 2) * 3 + c;
      d[(y * w + x) * 3 + c] = (s[i] + s[i + 3] + s[i + W] + s[i + W + 3]) / 4;
    }
    im = { d, w, h };
  }
  return im;
}
// Display-encoded RGB on a W × H grid; map(px, py) → [u, v] in the picture (0…1), px, py from the grid's
// centre in units of its half-diagonal.
function resample(im, W, H, map) {
  const out = new Float32Array(W * H * 3), hd = Math.hypot(W, H) / 2, { d, w, h } = im;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [u, v] = map((x + 0.5 - W / 2) / hd, (y + 0.5 - H / 2) / hd);
    const fx = Math.min(w - 1.001, Math.max(0, u * w - 0.5)), fy = Math.min(h - 1.001, Math.max(0, v * h - 0.5));
    const x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0, i = (y0 * w + x0) * 3, j = i + w * 3, o = (y * W + x) * 3;
    for (let c = 0; c < 3; c++) out[o + c] = encFast((d[i + c] * (1 - tx) + d[i + 3 + c] * tx) * (1 - ty) + (d[j + c] * (1 - tx) + d[j + 3 + c] * tx) * ty);
  }
  return out;
}

// ------------------------------------------------------------------ 1. framing

// Edge strength, and how well two edge maps line up (their correlation).
function edges(a, W, H) {
  const l = new Float32Array(W * H), o = new Float32Array(W * H);
  for (let i = 0; i < l.length; i++) l[i] = luma(a, i * 3);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; o[i] = Math.sqrt(Math.hypot(l[i + 1] - l[i - 1], l[i + W] - l[i - W])); }
  return o;
}
function correlation(a, b) {
  const n = a.length; let sa = 0, sb = 0, ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; }
  sa /= n; sb /= n;
  for (let i = 0; i < n; i++) { const p = a[i] - sa, q = b[i] - sb; ab += p * q; aa += p * p; bb += q * q; }
  return ab / Math.sqrt(aa * bb || 1);
}

const KN = Array.from({ length: 17 }, (_, i) => i / 16);
// The camera's JPEG on our frame: it is a centred crop where the two have different shapes.
function jpegMap(ours, cam, tx = 0, ty = 0) {
  const oa = ours.w / ours.h, ja = cam.w / cam.h, hd = Math.hypot(oa, 1) / 2;
  const kx = (hd / oa) * Math.max(1, oa / ja), ky = hd * Math.max(1, ja / oa);
  return (px, py) => [0.5 + px * kx + tx, 0.5 + py * ky + ty];
}

// How the camera framed the shot. `ours` is our rendering without lens corrections, `profiles` the
// lens's known distortion tables ({ knots, values }). Tried from no correction and from each table;
// a scale and a bend (r², r⁴) are then refined until the edges line up. → { distortion: { knots,
// values } or null when nothing needs correcting, shift: [x, y] (parts of the frame), score, plain }.
function matchFraming(ours, cam, profiles) {
  const oa = ours.w / ours.h, hd = Math.hypot(oa, 1) / 2;
  const curve = (prof, [s, k, k4]) => (r) => { const g = s * (1 + k * r * r + k4 * r ** 4); return (prof ? radialEval(prof, Math.min(1, r * g)) : 1) * g; };
  let from = [null, ...profiles].map((prof) => ({ prof, q: [1, 0, 0, 0, 0], v: -1 })), plain = 0;
  for (const [long, steps, rounds] of [[110, [0.02, 0.02, 0, 0.012, 0.012], 16], [260, [0.004, 0.006, 0.006, 0.002, 0.002], 14]]) {
    const W = Math.round(oa >= 1 ? long : long * oa), H = Math.round(oa >= 1 ? long / oa : long);
    const o = reduce(ours, long), c = edges(resample(reduce(cam, long), W, H, jpegMap(ours, cam)), W, H);
    const score = (prof, q) => {
      const g = curve(prof, q);
      return correlation(c, edges(resample(o, W, H, (px, py) => { const k = g(Math.hypot(px, py)); return [0.5 + (px * k * hd) / oa + q[3], 0.5 + py * k * hd + q[4]]; }), W, H));
    };
    for (const f of from) {
      f.v = score(f.prof, f.q);
      if (!f.prof && f.q[0] === 1 && !f.q[1]) plain = f.v;
      const st = steps.slice();
      for (let n = 0; n < rounds; n++) {
        let better = false;
        for (let a = 0; a < 5; a++) for (const dir of [1, -1]) {
          if (!st[a]) continue;
          const q = f.q.slice(); q[a] += dir * st[a];
          const v = score(f.prof, q);
          if (v > f.v) { f.v = v; f.q = q; better = true; break; }
        }
        if (!better) for (let a = 0; a < 5; a++) st[a] /= 2;
      }
    }
    from = [from.reduce((a, b) => (b.v > a.v + 0.004 ? b : a))];   // the finer pass only refines the best start
  }
  const { prof, q, v } = from[0], g = curve(prof, q), values = KN.map(g);
  const bends = values.some((x) => Math.abs(x - 1) > 0.0012);
  return { distortion: bends && v > 0.35 && v > plain + 0.002 && values.every((x) => x > 0.7 && x < 1.4) ? { knots: KN, values } : null, shift: v > 0.35 ? [q[3], q[4]] : [0, 0], score: v, plain };
}

// ------------------------------------------------------------------ 2, 3. colour and local brightness

// Smooth 3D grids fitted to weighted samples: least squares with trilinear weights, a penalty on the
// difference between neighbouring nodes (`smooth`, per axis) and a small pull to zero (`ridge`). The
// equations are gathered once (27 neighbours per node), so solving them doesn't depend on the samples.
export function fitGrid(dims, coords, target, weight, channels, smooth, ridge) {
  const [nx, ny, nz] = dims, N = nx * ny * nz, n = weight.length, st = [1, nx, nx * ny];
  const idx = new Int32Array(n * 8), cw = new Float32Array(n * 8), A = new Float64Array(N * 27), B = new Float64Array(N * channels);
  const off = [0, 1, 2, 3, 4, 5, 6, 7].map((c) => (c & 1) + ((c >> 1) & 1) * st[1] + (c >> 2) * st[2]);
  // Position of corner b seen from corner a in the 3 × 3 × 3 neighbourhood.
  const rel = off.map((_, a) => off.map((__, b) => 13 + ((b & 1) - (a & 1)) + (((b >> 1) & 1) - ((a >> 1) & 1)) * 3 + ((b >> 2) - (a >> 2)) * 9));
  const step = Array.from({ length: 27 }, (_, m) => (m % 3 - 1) + (Math.floor(m / 3) % 3 - 1) * st[1] + (Math.floor(m / 9) - 1) * st[2]);
  for (let i = 0; i < n; i++) {
    const at = (k) => Math.min(dims[k] - 1 - 1e-4, Math.max(0, coords[i * 3 + k] * (dims[k] - 1)));
    const x = at(0), y = at(1), z = at(2), bx = x | 0, by = y | 0, bz = z | 0, tx = x - bx, ty = y - by, tz = z - bz, base = bz * st[2] + by * st[1] + bx, q = i * 8;
    for (let c = 0; c < 8; c++) { idx[q + c] = base + off[c]; cw[q + c] = (c & 1 ? tx : 1 - tx) * ((c >> 1) & 1 ? ty : 1 - ty) * (c >> 2 ? tz : 1 - tz); }
    const w = weight[i];
    if (!w) continue;
    for (let a = 0; a < 8; a++) {
      const wa = cw[q + a] * w, k = idx[q + a];
      if (!wa) continue;
      for (let b = 0; b < 8; b++) A[k * 27 + rel[a][b]] += wa * cw[q + b];
      for (let c = 0; c < channels; c++) B[k * channels + c] += wa * target[i * channels + c];
    }
  }
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const k = z * st[2] + y * st[1] + x;
    A[k * 27 + 13] += ridge;
    [x < nx - 1, y < ny - 1, z < nz - 1].forEach((inside, a) => {
      if (!inside) return;
      const j = k + st[a], m = [1, 3, 9][a], s = smooth[a];
      A[k * 27 + 13] += s; A[j * 27 + 13] += s; A[k * 27 + 13 + m] -= s; A[j * 27 + 13 - m] -= s;
    });
  }
  const v = new Float32Array(N * channels), Ap = new Float64Array(N);
  for (let c = 0; c < channels; c++) {
    const x = new Float64Array(N), r = Float64Array.from({ length: N }, (_, k) => B[k * channels + c]), p = r.slice();
    let rs = r.reduce((s, e) => s + e * e, 0);
    const stop = rs * 1e-7;
    for (let it = 0; it < 120 && rs > stop; it++) {
      let pa = 0;
      for (let k = 0; k < N; k++) { let s = 0; for (let m = 0; m < 27; m++) { const a = A[k * 27 + m]; if (a) s += a * p[k + step[m]]; } Ap[k] = s; pa += s * p[k]; }
      const al = rs / pa; let r2 = 0;
      for (let k = 0; k < N; k++) { x[k] += al * p[k]; r[k] -= al * Ap[k]; r2 += r[k] * r[k]; }
      const be = r2 / rs; rs = r2;
      for (let k = 0; k < N; k++) p[k] = r[k] + be * p[k];
    }
    for (let k = 0; k < N; k++) v[k * channels + c] = x[k];
  }
  return { v, idx, cw };
}
function evalGrid({ v, idx, cw }, n, ch) {
  const o = new Float32Array(n * ch);
  for (let i = 0; i < n; i++) for (let k = i * 8; k < i * 8 + 8; k++) for (let c = 0; c < ch; c++) o[i * ch + c] += cw[k] * v[idx[k] * ch + c];
  return o;
}

// Mean colour difference (Oklab × 100, about ΔE) of two display-encoded pictures.
const lab = (a, i) => {
  const R = dec(a[i]), G = dec(a[i + 1]), B = dec(a[i + 2]);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
function difference(a, b, wt) {
  let s = 0, n = 0;
  for (let i = 0; i < wt.length; i += 3) if (wt[i]) { const p = lab(a, i * 3), q = lab(b, i * 3); s += wt[i] * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); n += wt[i]; }
  return n ? (s / n) * 100 : 0;
}

let looks = 0;
// A look for the engine: `lut` (LUT_N³ RGB corrections) and `gain` (GRID stops, or null). `id` stands
// for it in the engine's cache keys.
function makeLook(lut, gain, more) {
  const look = { id: ++looks, lut, gain, n: LUT_N, shape: SHAPE, dims: GRID, crisp: [0, 0], ...more };
  Object.defineProperty(look, 'toJSON', { value: () => `${look.id}:${look.crisp}` });
  return look;
}

// Where a display value sits in the table: spread out near white, where the display curve squeezes the
// sunlit colours together.
export const tableCoord = (x, k = SHAPE) => (1 - k) * x + k * x ** 6;

// The colour of the camera's JPEG. `ours`: our Standard rendering, framed like the JPEG.
export function matchColour(ours, cam, shift, { N = LUT_N, shape: k = SHAPE, smooth = SMOOTH, robust = 0.006, hold = null } = {}) {
  const oa = ours.w / ours.h, W = Math.round(oa >= 1 ? FIT_LONG : FIT_LONG * oa), H = Math.round(oa >= 1 ? FIT_LONG / oa : FIT_LONG), n = W * H;
  const hd = Math.hypot(oa, 1) / 2, toJ = jpegMap(ours, cam, -shift[0], -shift[1]);
  const base = resample(reduce(ours, FIT_LONG), W, H, (x, y) => [0.5 + (x * hd) / oa, 0.5 + y * hd]);
  const goal = resample(reduce(cam, FIT_LONG), W, H, toJ);
  // Edges count for little: a pixel's shift there is a large difference that isn't colour. Outside the
  // JPEG (it is a crop) nothing counts.
  const eo = edges(base, W, H), ej = edges(goal, W, H), wt = new Float32Array(n), R = Math.hypot(W, H) / 2;
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const i = y * W + x, [u, v] = toJ((x + 0.5 - W / 2) / R, (y + 0.5 - H / 2) / R);
    if (u < 0.004 || v < 0.004 || u > 0.996 || v > 0.996) continue;
    const e = Math.max(eo[i], ej[i]) ** 2;
    wt[i] = 1 / (1 + (e / 0.06) ** 2);
  }
  const test = hold && Float32Array.from(wt, (v, i) => (hold(i % W, Math.floor(i / W)) ? v : 0));
  if (hold) test.forEach((v, i) => { if (v) wt[i] = 0; });
  const total = wt.reduce((s, x) => s + x, 0);
  if (total < n * 0.05) return null;
  // The table's samples, plus two pins: black stays black and white stays white.
  const coords = new Float32Array(n * 3 + 6), goalLin = goal.map(decFast);
  for (let i = 0; i < n * 3; i++) coords[i] = tableCoord(base[i], k);
  coords.fill(1, n * 3 + 3);
  const cells = new Float32Array(n * 3), stops = new Float32Array(n), cur = new Float32Array(n * 3);
  let table = null, local = null, gain = new Float32Array(n);
  for (let round = 0; round < 3; round++) {
    const target = new Float32Array(n * 3 + 6), w = new Float32Array(n + 2);
    for (let i = 0; i < n; i++) {
      const g = 2 ** -gain[i]; let off = 0;
      for (let c = 0; c < 3; c++) {
        const k = i * 3 + c, t = encFast(Math.min(1, goalLin[k] * g));
        target[k] = t - base[k];
        if (round) off += (t - cur[k]) ** 2;
      }
      w[i] = wt[i] / (1 + off / robust);   // what doesn't fit (something that moved) counts less
    }
    w[n] = 30; w[n + 1] = 60;
    const s = (n / N ** 2) * smooth;
    table = fitGrid([N, N, N], coords, target, w, 3, [s, s, s], 1e-3);
    const d = evalGrid(table, n, 3);
    for (let i = 0; i < n * 3; i++) cur[i] = Math.min(1, Math.max(0, base[i] + d[i]));
    const gw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = 0.2126 * decFast(cur[i * 3]) + 0.7152 * decFast(cur[i * 3 + 1]) + 0.0722 * decFast(cur[i * 3 + 2]), b = luma(goalLin, i * 3), le = Math.log2((b + 0.004) / (a + 0.004));
      cells[i * 3] = (i % W + 0.5) / W; cells[i * 3 + 1] = (Math.floor(i / W) + 0.5) / H; cells[i * 3 + 2] = luma(cur, i * 3);
      stops[i] = Math.max(-1.5, Math.min(1.5, le));
      gw[i] = (wt[i] * Math.min(1, a / 0.01)) / (1 + (le / 0.8) ** 2);
    }
    const g = (n / (GRID[0] * GRID[1])) * 0.08;
    local = fitGrid(GRID, cells, stops, gw, 1, [g, g, g], (n / CELLS) * 0.02);
    gain = evalGrid(local, n, 1);
  }
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) out[i] = encFast(Math.min(1, decFast(cur[i]) * 2 ** gain[(i / 3) | 0]));
  if (hold) return { base, goal, out, test, W, H };
  return makeLook(table.v, local.v, { err: [difference(base, goal, wt), difference(out, goal, wt)].map((v) => Math.round(v * 100) / 100) });
}

// ------------------------------------------------------------------ 4. crispness

// Contrast of detail one, two and four pixels wide (RMS of luma, 0…255).
function detailBands({ data, w, h }) {
  let y = new Float32Array(w * h);
  for (let i = 0; i < y.length; i++) y[i] = luma(data, i * 4);
  const out = [], m = Math.max(8, Math.round(w * 0.03));
  for (const s of [1, 2, 4]) {
    const t = new Float32Array(w * h), o = new Float32Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0, k = j * w; i < w; i++, k++) t[k] = (y[k - Math.min(i, s)] + 2 * y[k] + y[k + Math.min(w - 1 - i, s)]) / 4;
    let e = 0, n = 0;
    for (let j = 0; j < h; j++) for (let i = 0, k = j * w; i < w; i++, k++) {
      o[k] = (t[k - Math.min(j, s) * w] + 2 * t[k] + t[k + Math.min(h - 1 - j, s) * w]) / 4;
      if (j >= m && j < h - m && i >= m && i < w - m) { e += (y[k] - o[k]) ** 2; n++; }
    }
    out.push(Math.sqrt(e / n));
    y = o;
  }
  return out;
}
const CRISP_MAX = [1.6, 1];
export const JPEG_LONG = 1280;   // the size of the JPEG to match against
// Sets look.crisp so our rendering has the JPEG's detail contrast. `render(w, h)` renders the framed
// photo with the look as it stands ({ data, w, h }). A few renders: the boosts' effect on each band is
// measured, not assumed. Noise the camera removed from its JPEG never softens ours.
export function matchCrisp(render, cam, look, oa) {
  if (Math.max(cam.w, cam.h) < 1000) return;   // too small to tell
  // Our frame at the JPEG's scale (the JPEG is a centred crop where the shapes differ).
  const ja = cam.w / cam.h;
  const h = Math.round(cam.h * Math.max(1, ja / oa)), w = Math.round(h * oa);
  const goal = detailBands(cam), measure = (c) => { look.crisp = c; return detailBands(render(w, h)); };
  let c = [0, 0], at = measure(c);
  for (let round = 0; round < 2; round++) {
    const step = 0.4, d = [measure([c[0] + step, c[1]]), measure([c[0], c[1] + step])];
    // Least squares on the log of each band, the finest counting most.
    let [aa, ab, bb, ra, rb] = [1e-4, 0, 1e-4, 0, 0];
    [1, 0.8, 0.5].forEach((wt, i) => {
      const x = Math.log(d[0][i] / at[i]) / step, y = Math.log(d[1][i] / at[i]) / step, r = Math.log(Math.max(1e-3, goal[i]) / at[i]);
      aa += wt * x * x; ab += wt * x * y; bb += wt * y * y; ra += wt * x * r; rb += wt * y * r;
    });
    const det = aa * bb - ab * ab, lim = (v, i) => Math.min(CRISP_MAX[i], Math.max(0, v));
    let a = c[0] + (ra * bb - rb * ab) / det, b = c[1] + (rb * aa - ra * ab) / det;
    if (b < 0) { b = 0; a = c[0] + (ra + ab * c[1]) / aa; } else if (a < 0) { a = 0; b = c[1] + (rb + ab * c[0]) / bb; }
    c = [lim(a, 0), lim(b, 1)];
    at = measure(c);
  }
  look.crisp = c.map((v) => Math.round(v * 1000) / 1000);
}

// ------------------------------------------------------------------ one photo

// Matches a RAW to its camera JPEG. `render(lens)` gives our Standard rendering of the whole frame
// ({ data, w, h }, about 2 × FIT_LONG) with the lens profile `lens` (null: none); `cam` is the JPEG
// ({ data, w, h }); `prof` the lens's own profile (lens.js, lensfun.js) or null.
// → { look, lens }: `look` null when there is nothing to go by; `lens` (the engine's profile.matched)
// null when the camera corrected nothing, undefined when that can't be told (the lens's own then applies).
export function matchPhoto(render, cam, prof) {
  if (!cam || Math.max(cam.w, cam.h) < 160) return { look: null };
  const jpeg = linear(cam), first = render(null);
  if (!first) return { look: null };
  const f = matchFraming(linear(first), jpeg, prof?.distortion ? [prof.distortion] : []);
  // Colour fringes and vignetting from the lens's profile stay (the look is fitted with them on).
  const extra = prof?.defaultOn ? { vignetting: prof.vignetting, chromatic: prof.chromatic } : { vignetting: null, chromatic: prof?.chromatic || null };
  // More than a sixth of a percent off centre is the camera's cut of the sensor, not our measuring.
  const shift = Math.hypot(...f.shift) > 0.0016 ? f.shift : null;
  const lens = f.score <= 0.35 ? undefined : f.distortion || shift || extra.vignetting || extra.chromatic ? { source: prof?.source || null, defaultOn: true, exact: true, distortion: f.distortion, shift, ...extra } : null;
  const ours = lens ? render(lens) : first;
  const look = matchColour(linear(ours), jpeg, shift ? [0, 0] : f.shift);
  // Still far off after the match: not the same picture.
  if (!look || look.err[1] > 6 || look.err[1] > look.err[0]) return { look: null, lens };
  return { look, lens, framing: f };
}

// ------------------------------------------------------------------ the camera's usual look

// For RAWs without a JPEG big enough: the average table of a camera's matched photos, as whole
// numbers (1/10000) for the settings. `prev`: the average so far.
export function averageLook(prev, look) {
  const n = Math.min(prev?.photos || 0, 11);
  return { v: 3, photos: n + 1, crisp: look.crisp.map((x, i) => Math.round((((prev?.crisp?.[i] || 0) * n + x) / (n + 1)) * 1000) / 1000), lut: Array.from(look.lut, (x, i) => Math.round(((prev ? prev.lut[i] * n : 0) + x * 1e4) / (n + 1))) };
}
export const storedLook = (s) => (s?.v === 3 && s.lut?.length === NODES * 3 ? makeLook(Float32Array.from(s.lut, (x) => x / 1e4), null, { crisp: s.crisp || [0, 0] }) : null);
// A black-and-white picture style says nothing about the camera's colour.
export const isColour = ({ data }) => { let s = 0; for (let i = 0; i < data.length; i += 64) s += Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]); return s / (data.length / 64) > 2.5; };

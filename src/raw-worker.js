// Web Worker: decodes camera RAW files with LibRaw (compiled to WebAssembly from native/).
// Output: full-resolution linear RGBA half-floats for the GPU, plus a small display-referred
// 8-bit preview for thumbnails, picking and statistics.
import createModule from './vendor/libraw/lumen-raw.js';
import { toneFwd, rawLook, rawGain, SCENE_CONTRAST, sceneWhiteGain, SRGB_TO_REC2020 as A, REC2020_TO_SRGB as B } from '../engine/src/color.js';

let modPromise = null;
let halfLUT = null;

function floatToHalf(v) {
  const f = new Float32Array([v]);
  const x = new Uint32Array(f.buffer)[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x7fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x800000) >> (1 - exp);
    return sign | ((mant + 0x1000) >> 13);
  }
  if (exp >= 31) return sign | 0x7c00;
  const h = sign | (exp << 10) | ((mant + 0x1000) >> 13);
  return h;
}

function lut() {
  if (halfLUT) return halfLUT;
  halfLUT = new Uint16Array(65536);
  for (let i = 0; i < 65536; i++) halfLUT[i] = floatToHalf(i / 65535);
  return halfLUT;
}

// Display preview with the same transform as the GPU pipeline at default settings:
// sRGB-linear * gain -> Rec.2020 -> RAW base look -> RGB tone with a white point (sceneTone) -> sRGB.
const enc = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(Math.min(c, 1), 1 / 2.4) - 0.055);
const TONE_MAX = 16, WG = sceneWhiteGain(SCENE_CONTRAST);
const tone = new Float32Array(8192);
for (let i = 0; i < tone.length; i++) tone[i] = Math.min(1, toneFwd((i / (tone.length - 1)) * TONE_MAX, SCENE_CONTRAST) * WG);
const toneAt = (v) => tone[Math.min(tone.length - 1, Math.max(0, Math.round((v / TONE_MAX) * (tone.length - 1))))];

function preview(src, w, h, gain, long = 1024) {
  const s = Math.min(1, long / Math.max(w, h));
  const pw = Math.max(1, Math.round(w * s)), ph = Math.max(1, Math.round(h * s));
  const out = new Uint8ClampedArray(pw * ph * 4);
  const step = 1 / s;
  const taps = Math.max(1, Math.min(4, Math.floor(step)));
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      let r = 0, g = 0, b = 0;
      for (let ty = 0; ty < taps; ty++) {
        const sy = Math.min(h - 1, Math.floor((y + (ty + 0.5) / taps) * step));
        for (let tx = 0; tx < taps; tx++) {
          const sx = Math.min(w - 1, Math.floor((x + (tx + 0.5) / taps) * step));
          const i = (sy * w + sx) * 3;
          r += src[i]; g += src[i + 1]; b += src[i + 2];
        }
      }
      const k = gain / (taps * taps * 65535);
      const R = r * k, G = g * k, Bb = b * k;
      const s = rawLook([Math.max(0, A[0][0] * R + A[0][1] * G + A[0][2] * Bb), Math.max(0, A[1][0] * R + A[1][1] * G + A[1][2] * Bb), Math.max(0, A[2][0] * R + A[2][1] * G + A[2][2] * Bb)]);
      // Plain scalars from here on: this runs for every preview pixel.
      const hi = Math.max(s[0], s[1], s[2]), lo = Math.min(s[0], s[1], s[2]);
      const H = toneAt(hi), Lo = toneAt(lo), kt = hi - lo > 1e-9 ? (H - Lo) / (hi - lo) : 0;
      const q0 = Lo + (s[0] - lo) * kt, q1 = Lo + (s[1] - lo) * kt, q2 = Lo + (s[2] - lo) * kt;
      const o = (y * pw + x) * 4;
      out[o] = enc(Math.max(0, B[0][0] * q0 + B[0][1] * q1 + B[0][2] * q2)) * 255;
      out[o + 1] = enc(Math.max(0, B[1][0] * q0 + B[1][1] * q1 + B[1][2] * q2)) * 255;
      out[o + 2] = enc(Math.max(0, B[2][0] * q0 + B[2][1] * q1 + B[2][2] * q2)) * 255;
      out[o + 3] = 255;
    }
  }
  return { data: out, w: pw, h: ph };
}

self.onmessage = async ({ data: msg }) => {
  const { id, buffer, quality = 3, half = 0, preview: wantPreview = true, long = 0 } = msg;
  const tIn = performance.now();
  try {
    const M = await (modPromise ||= createModule());
    const bytes = new Uint8Array(buffer);
    const ptr = M._malloc(bytes.length);
    if (!ptr) throw new Error('Not enough memory to open this file');
    M.HEAPU8.set(bytes, ptr);
    const t0 = performance.now();
    const r = M._lr_decode(ptr, bytes.length, quality, half);
    const t1 = performance.now();
    M._free(ptr);
    if (r !== 0) throw new Error(M.UTF8ToString(M._lr_error(r)));
    const w = M._lr_width(), h = M._lr_height();
    const meta = JSON.parse(M.UTF8ToString(M._lr_meta()));
    const dp = M._lr_data();
    const src = new Uint16Array(M.HEAPU8.buffer, dp, w * h * 3);
    // Default brightening (RAW_EV) plus the camera’s DNG baseline exposure.
    const gain = rawGain(meta);
    const pv = wantPreview ? preview(src, w, h, gain) : null;
    const t2 = performance.now();
    const L = lut();
    // `long`: a small copy only (box-averaged to about that long edge), for analysis that doesn't need
    // every pixel (Match my camera): much less to convert, send and upload.
    const f = long && Math.max(w, h) > long ? Math.ceil(Math.max(w, h) / long) : 1;
    const ow = Math.floor(w / f), oh = Math.floor(h / f);
    const out = new Uint16Array(ow * oh * 4);
    if (f === 1) {
      for (let i = 0, j = 0; i < src.length; i += 3, j += 4) {
        out[j] = L[src[i]];
        out[j + 1] = L[src[i + 1]];
        out[j + 2] = L[src[i + 2]];
        out[j + 3] = 0x3c00;
      }
    } else {
      const n = f * f;
      for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
        let r = 0, g = 0, b = 0;
        for (let yy = 0; yy < f; yy++) { let i = ((y * f + yy) * w + x * f) * 3; for (let xx = 0; xx < f; xx++, i += 3) { r += src[i]; g += src[i + 1]; b += src[i + 2]; } }
        const j = (y * ow + x) * 4;
        out[j] = L[Math.round(r / n)]; out[j + 1] = L[Math.round(g / n)]; out[j + 2] = L[Math.round(b / n)]; out[j + 3] = 0x3c00;
      }
    }
    M._lr_free();
    meta.decodeMs = Math.round(performance.now() - t0);
    meta.timing = { setup: Math.round(t0 - tIn), libraw: Math.round(t1 - t0), preview: Math.round(t2 - t1), convert: Math.round(performance.now() - t2) };
    self.postMessage({ id, ok: true, w: ow, h: oh, meta, gain, data: out, preview: pv }, pv ? [out.buffer, pv.data.buffer] : [out.buffer]);
  } catch (err) {
    try { (await modPromise)?._lr_free(); } catch { /* ignore */ }
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};

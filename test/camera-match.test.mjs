import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchPhoto, averageLook, storedLook, isColour, LUT_N, tableCoord } from '../src/camera-match.js';
import { opticsLut } from '../engine/src/pipeline.js';

// A picture with colour patches, gradients and edges, sampled at any point (0…1).
const scene = (u, v) => {
  const a = Math.floor(u * 9), b = Math.floor(v * 6), k = (a * 7 + b * 13) % 11, e = Math.sin(u * 60) * Math.sin(v * 47) > 0.6 ? 0.12 : 0;
  return [0.12 + 0.7 * ((k * 3) % 11) / 11 + 0.1 * u - e, 0.12 + 0.7 * ((k * 5 + 2) % 11) / 11 + 0.08 * v - e, 0.12 + 0.7 * ((k * 7 + 4) % 11) / 11 - e];
};
const picture = (w, h, f, at = (u, v) => [u, v]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = (x + 0.5) / w, v = (y + 0.5) / h;
    f(scene(...at(u, v)), u, v).forEach((c, i) => { data[(y * w + x) * 4 + i] = Math.round(Math.min(1, Math.max(0, c)) * 255); });
    data[(y * w + x) * 4 + 3] = 255;
  }
  return { data, w, h };
};
const same = (c) => c;
// A camera's rendering: contrast, a warm cast, more colour.
const camera = ([r, g, b]) => { const l = 0.3 * r + 0.6 * g + 0.1 * b; return [r, g, b].map((c, i) => { const s = l + (c - l) * 1.3 + [0.03, 0, -0.03][i]; return s + 0.12 * Math.sin((s - 0.5) * Math.PI) * Math.sin(Math.max(0, Math.min(1, s)) * Math.PI); }); };
// The picture as the engine frames it with a lens profile.
const framed = (lens) => {
  const g = lens ? opticsLut({ profile: true, distortion: 100, vignetting: 100, ca: false }, lens, 1.5) : null;
  return picture(600, 400, same, (u, v) => {
    if (!g) return [u, v];
    const x = (u - 0.5) * 1.5 * g.fill, y = (v - 0.5) * g.fill, r = Math.min(31.99, (Math.hypot(x, y) / (Math.hypot(1.5, 1) / 2)) * 32), i = Math.floor(r), k = g.data[i * 4 + 1] + (g.data[i * 4 + 5] - g.data[i * 4 + 1]) * (r - i);
    return [0.5 + (x * k) / 1.5 + g.shift[0], 0.5 + y * k + g.shift[1]];
  });
};

test('the camera\'s colour is found, and its error falls to a fraction', () => {
  const r = matchPhoto(framed, picture(900, 600, camera), null);
  assert.ok(r.look, 'a look');
  assert.ok(r.look.err[0] > 3 && r.look.err[1] < 0.6, r.look.err.join(' → '));
  assert.equal(r.lens, null, 'nothing to straighten');
  assert.equal(r.look.lut.length, LUT_N ** 3 * 3);
});

test('a JPEG the camera straightened gives a lens profile that frames ours the same', () => {
  const bend = (u, v) => { const x = (u - 0.5) * 1.5, y = v - 0.5, k = 0.985 * (1 - 0.05 * (x * x + y * y) / 0.8125); return [0.5 + (x * k) / 1.5, 0.5 + y * k]; };
  const r = matchPhoto(framed, picture(900, 600, camera, bend), null);
  assert.ok(r.lens?.distortion, 'a distortion profile');
  const at = (i) => r.lens.distortion.values[i];
  assert.ok(Math.abs(at(8) - 0.985 * (1 - 0.05 * 0.25)) < 0.003, `half way out: ${at(8)}`);
  assert.ok(Math.abs(at(15) - 0.985 * (1 - 0.05 * 0.88)) < 0.004, `near the corner: ${at(15)}`);
  assert.ok(r.look.err[1] < 0.8, r.look.err.join(' → '));
});

test('a thumbnail-sized JPEG is not matched', () => {
  assert.deepEqual(matchPhoto(framed, picture(120, 80, camera), null), { look: null });
});

test('a camera\'s usual look is the average of its photos and survives storage', () => {
  const { look } = matchPhoto(framed, picture(900, 600, camera), null);
  const s = JSON.parse(JSON.stringify(averageLook(averageLook(null, look), look)));
  assert.equal(s.photos, 2);
  const back = storedLook(s);
  assert.ok(back.lut.every((v, i) => Math.abs(v - look.lut[i]) < 1e-3));
  assert.equal(storedLook({ look: {}, base: 2 }), null, 'looks from before are ignored');
});

test('black-and-white pictures are recognised', () => {
  assert.equal(isColour(picture(90, 60, camera)), true);
  assert.equal(isColour(picture(90, 60, ([r, g, b]) => [g, g, g])), false);
});

test('the table\'s coordinate runs 0 to 1, always rising', () => {
  assert.equal(tableCoord(0), 0); assert.equal(tableCoord(1), 1);
  for (let i = 1; i <= 100; i++) assert.ok(tableCoord(i / 100) > tableCoord((i - 1) / 100));
});

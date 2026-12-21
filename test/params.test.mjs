import { test } from 'node:test';
import assert from 'node:assert/strict';
// params.js pulls in browser-only modules (platform.js); give them just enough to load.
globalThis.window ??= globalThis;
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.document ??= { documentElement: { dataset: {} } };
const { defaultParams, effectiveParams } = await import('../src/params.js');

const edited = () => {
  const p = defaultParams();
  p.exposure = 1.5; p.shadows = 20;
  p.ai.light.amount = 60;
  return p;
};

test('Light off resets basic tone and keeps Studio Light', () => {
  const p = edited(); p.off = { light: true };
  const e = effectiveParams(p);
  assert.equal(e.exposure, 0);
  assert.equal(e.shadows, 0);
  assert.equal(e.ai.light.amount, 60);
});

test('Studio Light off resets ai.light only', () => {
  const p = edited(); p.off = { studio: true };
  const e = effectiveParams(p);
  assert.equal(e.exposure, 1.5);
  assert.equal(e.shadows, 20);
  assert.deepEqual(e.ai.light, defaultParams().ai.light);
});

test('Highlights and Shadows leave middle grey nearly alone, and no tone slider reverses a ramp', async () => {
  const { ZONE_SHAPES_2 } = await import('../engine/src/pipeline.js');
  const { toneFwd, sceneWhiteGain, SCENE_CONTRAST: K } = await import('../engine/src/color.js');
  const X = (Y) => Math.min(1, toneFwd(Y, K) * sceneWhiteGain(K)) ** (1 / 2.2);
  const at = (z, x) => { const w = x < z[0] ? z[1] : z[2]; return w < 0 ? 1 : 0.5 + 0.5 * Math.cos(Math.max(-1, Math.min(1, (x - z[0]) / w)) * Math.PI); };
  for (const [name, [up, ev, down]] of Object.entries(ZONE_SHAPES_2)) for (const [z, amount] of [[up, ev[0]], [down, -ev[1]]]) {
    for (let e = -8; e < 1.4; e += 0.02) assert.ok(1 + (amount * (at(z, X(2 ** (e + 0.02))) - at(z, X(2 ** e)))) / 0.02 > 0.3, `${name} at ${e.toFixed(2)} EV`);
    if (name === 'highlights') assert.ok(Math.abs(amount * at(z, X(0.18))) < 0.35, `highlights at middle grey: ${amount * at(z, X(0.18))}`);
    if (name === 'shadows') assert.ok(Math.abs(amount * at(z, X(0.18))) < 0.75, `shadows at middle grey: ${amount * at(z, X(0.18))}`);
  }
});

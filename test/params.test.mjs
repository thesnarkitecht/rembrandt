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

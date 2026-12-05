import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPasses } from '../engine/src/passes.js';

const pass = (name, on = true, runs = []) => ({
  key: (p) => (on && p[name] ? `${name}=${p[name]}` : ''),
  run: (engine, p, ...rest) => { runs.push(name); return { from: name, input: rest.at(-1) }; },
});

test('with no active pass a stage has an empty key and is skipped', () => {
  const ps = createPasses();
  ps.use('source', pass('warp'));
  assert.equal(ps.key('source', {}), '');
});

test('a stage key changes when any of its passes changes', () => {
  const ps = createPasses();
  ps.use('source', pass('warp'));
  ps.use('source', pass('retouch'));
  const a = ps.key('source', { warp: 1, retouch: 1 });
  assert.notEqual(a, ps.key('source', { warp: 1, retouch: 2 }));
  assert.notEqual(a, ps.key('source', { warp: 2, retouch: 1 }));
  assert.notEqual(ps.key('source', { warp: 1 }), ps.key('source', { retouch: 1 }));
});

test('passes run in the order they were added, each on the last one\'s result, skipping inactive ones', () => {
  const runs = [], ps = createPasses();
  ps.use('host', pass('refocus', true, runs));
  ps.use('host', pass('local', true, runs));
  ps.use('host', pass('lens', true, runs));
  const out = ps.run('host', {}, { refocus: 1, lens: 1 }, { ctx: 1 }, 'main');
  assert.deepEqual(runs, ['refocus', 'lens']);
  assert.deepEqual(out, { from: 'lens', input: { from: 'refocus', input: 'main' } });
});

test('host passes do not affect the source key, and the other way round', () => {
  const ps = createPasses();
  ps.use('host', pass('local'));
  ps.use('source', pass('warp'));
  assert.equal(ps.key('source', { local: 5 }), '');
  assert.equal(ps.key('host', { warp: 5 }), '');
});

test('a pass that returns nothing leaves the input as it was', () => {
  const ps = createPasses();
  ps.use('source', { key: () => 'x', run: () => undefined });
  assert.equal(ps.run('source', {}, {}, undefined, 'in'), 'in');
});

test('a generative fill patch arriving changes the source key (no manual cache flush needed)', async () => {
  const { retouchPasses } = await import('../src/retouch.js');
  const { patches } = await import('../src/inpaint.js');
  const ps = createPasses();
  ps.use('source', retouchPasses);
  const p = { retouch: [{ mode: 'fill', fill: { key: 'patch-test-1' } }] };
  const before = ps.key('source', p);
  assert.notEqual(before, '');
  patches.set('patch-test-1', { w: 1, h: 1, data: new Uint8Array(4) });
  assert.notEqual(ps.key('source', p), before);
});

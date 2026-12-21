import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hydrate } from '../src/edit.js';

test('an edit made before profiles existed keeps Rembrandt Standard', () => {
  const p = hydrate({ v: 1, exposure: 0.5 }, 1.5);
  assert.equal(p.profile, 'standard');
  assert.equal(p.exposure, 0.5);
});

test('a current edit keeps its profile', () => {
  assert.equal(hydrate({ v: 1, profile: 'color' }, 1.5).profile, 'color');
});

test('a missing or unknown edit version opens with the defaults', () => {
  for (const stored of [null, undefined, { v: 2, exposure: 3 }, { exposure: 3 }]) {
    const p = hydrate(stored, 1.5);
    assert.equal(p.exposure, 0);
    assert.equal(p.profile, 'camera');
    assert.equal(p.optics.profile, 'match');
  }
});

test('edits from before Camera Matching keep the framing and colour they were made on', () => {
  const p = hydrate({ v: 1, profile: 'color', optics: { profile: 'auto' } }, 1.5);
  assert.equal(p.optics.profile, 'auto');
  assert.equal(p.zones, 1, 'and the tone sliders as they were');
  assert.equal(p.profile, 'color');
  assert.equal(hydrate({ v: 1, profile: 'color' }, 1.5).optics.profile, 'auto');
  assert.equal(hydrate({ v: 1, optics: { profile: false } }, 1.5).optics.profile, false);
  // “Match my camera” (up to 0.3.36) is now Camera Matching.
  const old = hydrate({ v: 1, profile: 'color', cameraLook: true }, 1.5);
  assert.equal(old.profile, 'camera');
  assert.ok(!('cameraLook' in old));
});

test('a partial edit is filled from the defaults for its aspect', () => {
  const p = hydrate({ v: 1, profile: 'color', contrast: 12 }, 2);
  assert.equal(p.contrast, 12);
  assert.equal(p.geometry.crop.w, 2);
  assert.deepEqual(p.masks, []);
});

test('hydrating never shares objects with the stored edit', () => {
  const stored = { v: 1, profile: 'color', masks: [{ id: 'm1' }] };
  hydrate(stored, 1.5).masks.push({ id: 'm2' });
  assert.equal(stored.masks.length, 1);
});

import { createEditSession } from '../src/edit.js';

// Fake effects: records each call by name.
function fakeEffects() {
  const calls = [];
  const fx = { calls, state: { activeMaskId: null, activeComp: 0 } };
  for (const k of ['persist', 'updateUndo', 'rebuildPanel', 'refreshPanel', 'aiEnsure', 'render', 'animate']) fx[k] = (...a) => calls.push([k, ...a]);
  fx.count = (k) => calls.filter((c) => c[0] === k).length;
  return fx;
}
const edit = (o = {}) => hydrate({ v: 1, profile: 'color', ...o }, 1.5);

test('replace then undo returns the previous edit', () => {
  const s = createEditSession(fakeEffects());
  s.open(edit({ exposure: 1 }));
  s.replace(edit({ exposure: 2 }));
  assert.equal(s.params.exposure, 2);
  s.undo();
  assert.equal(s.params.exposure, 1);
  s.redo();
  assert.equal(s.params.exposure, 2);
});

test('an edit arriving from another device resets Undo and is not saved again', () => {
  const fx = fakeEffects();
  const s = createEditSession(fx);
  s.open(edit({ exposure: 1 }));
  s.replace(edit({ exposure: 2 }));
  const saves = fx.count('persist');
  s.replace(edit({ exposure: 3 }), { history: 'reset' });
  assert.equal(fx.count('persist'), saves);
  assert.equal(s.undo(), false);
  assert.equal(s.params.exposure, 3);
});

test('after a replace that drops the selected mask, the last mask is selected', () => {
  const fx = fakeEffects();
  const s = createEditSession(fx);
  s.open(edit({ masks: [{ id: 'a' }, { id: 'b' }] }));
  fx.state.activeMaskId = 'a';
  fx.state.activeComp = 2;
  s.replace(edit({ masks: [{ id: 'b' }, { id: 'c' }] }));
  assert.equal(fx.state.activeMaskId, 'c');
  assert.equal(fx.state.activeComp, 0);
  s.replace(edit({ masks: [] }));
  assert.equal(fx.state.activeMaskId, null);
});

test('a replace that keeps the selected mask leaves the selection alone', () => {
  const fx = fakeEffects();
  const s = createEditSession(fx);
  s.open(edit({ masks: [{ id: 'a' }, { id: 'b' }] }));
  fx.state.activeMaskId = 'a';
  fx.state.activeComp = 1;
  s.replace(edit({ masks: [{ id: 'a' }], exposure: 1 }));
  assert.equal(fx.state.activeMaskId, 'a');
  assert.equal(fx.state.activeComp, 1);
});

test('every kind of replace starts AI, refreshes the panel and renders exactly once', () => {
  for (const history of ['push', 'reset', 'keep']) {
    const fx = fakeEffects();
    const s = createEditSession(fx);
    s.open(edit());
    fx.calls.length = 0;
    s.replace(edit({ exposure: 1 }), { history });
    assert.equal(fx.count('aiEnsure'), 1, history);
    assert.equal(fx.count('render'), 1, history);
    assert.equal(fx.count('rebuildPanel') + fx.count('refreshPanel'), 1, history);
  }
});

test('undo and redo save the edit they land on', () => {
  const fx = fakeEffects();
  const s = createEditSession(fx);
  s.open(edit());
  s.replace(edit({ exposure: 1 }));
  fx.calls.length = 0;
  s.undo();
  assert.equal(fx.count('persist'), 1);
  assert.equal(fx.count('aiEnsure'), 1);
});

test('a replace with the same edit adds no Undo step and no save', () => {
  const fx = fakeEffects();
  const s = createEditSession(fx);
  s.open(edit({ exposure: 1 }));
  s.replace(edit({ exposure: 1 }));
  assert.equal(fx.count('persist'), 0);
  assert.equal(s.history.canUndo, false);
});

test('the develop animation plays from the previous edit when asked', () => {
  const fx = fakeEffects();
  const s = createEditSession(fx);
  s.open(edit({ exposure: 1 }));
  s.replace(edit({ exposure: 2 }), { animate: true });
  const [, was] = fx.calls.find((c) => c[0] === 'animate');
  assert.equal(was.exposure, 1);
});

test('commit after an in-place change adds one Undo step', () => {
  const fx = fakeEffects();
  const s = createEditSession(fx);
  s.open(edit());
  s.params.exposure = 0.7;
  s.commit();
  s.commit();
  assert.equal(fx.count('persist'), 1);
  s.undo();
  assert.equal(s.params.exposure, 0);
});

test('set changes one setting in place, and commit makes it one Undo step', () => {
  const fx = fakeEffects();
  const s = createEditSession(fx);
  s.open(edit());
  s.set('exposure', 0.4);
  s.set('ai.light.amount', 30);
  assert.equal(s.params.exposure, 0.4);
  assert.equal(s.params.ai.light.amount, 30);
  assert.equal(fx.count('persist'), 0);
  s.commit();
  s.undo();
  assert.equal(s.params.exposure, 0);
  assert.equal(s.params.ai.light.amount, edit().ai.light.amount);
});

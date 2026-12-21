import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDeveloper } from '../src/develop-session.js';

const P = (exposure = 0) => ({ exposure, geometry: { crop: { h: 1 } } });

// A fake engine that records what it was given, and fake decoding/binding.
function setup({ viewerPhoto = { id: 'open' } } = {}) {
  const log = [];
  const engine = {
    camKey: null,
    async setImage(src, stats) { log.push(['setImage', src.id, stats]); },
    setLensProfile(p) { log.push(['lens', p]); },
    readPixels(p, w, h, v) { log.push(['read', p.exposure, w, h, this.camKey]); return new Uint8Array(w * h * 4); },
  };
  const deps = {
    engine,
    viewer: { photo: () => viewerPhoto, show: async (e) => log.push(['show', e.id]) },
    decode: async (e) => ({ src: { id: e.id }, sample: { id: e.id }, aspect: 1.5, camKey: e.cam || null, meta: { lens: e.lens } }),
    stats: (sample) => ({ of: sample.id }),
    prepareLook: async (e, d) => (d.meta.lens ? `lensfun:${d.meta.lens}` : null),
    applyLook: (e, d, ready) => engine.setLensProfile(ready),
    prepare: async (work, p) => log.push(['prepare', work.photo.id, p.exposure]),
    mats: () => ({}),
  };
  return { log, engine, developer: createDeveloper(deps) };
}

test('a session sets the engine up as the editor would: stats, camera and lens', async () => {
  const { log, engine, developer } = setup();
  const s = await developer.open({ id: 'b', cam: 'Canon R5', lens: 'RF 50' });
  assert.deepEqual(log[0], ['setImage', 'b', { of: 'b' }]);
  assert.equal(engine.camKey, 'Canon R5');
  assert.deepEqual(log[1], ['lens', 'lensfun:RF 50']);
  await s.render(P(1), 40, 20);
  assert.deepEqual(log.slice(-2), [['prepare', 'b', 1], ['read', 1, 40, 20, 'Canon R5']]);
  s.close();
});

test('restore puts the open photo back after sessions, and the viewer renders again', async () => {
  const { log, developer } = setup();
  const s = await developer.open({ id: 'b' });
  assert.equal(developer.borrowed, true);
  s.close();
  await developer.restore();
  assert.deepEqual(log.at(-1), ['show', 'open']);
  assert.equal(developer.borrowed, false);
});

test('restore does nothing when no session used the engine', async () => {
  const { log, developer } = setup();
  await developer.restore();
  assert.equal(log.length, 0);
});

test('restore with no photo open just frees the viewer', async () => {
  const { log, developer } = setup({ viewerPhoto: null });
  (await developer.open({ id: 'b' })).close();
  await developer.restore();
  assert.equal(log.filter((x) => x[0] === 'show').length, 0);
  assert.equal(developer.borrowed, false);
});

test('a failed open still lets the next session run and restore', async () => {
  const { log, developer } = setup();
  await assert.rejects(developer.open({ id: 'bad', get cam() { throw new Error('no file'); } }));
  const s = await developer.open({ id: 'c' });
  s.close();
  await developer.restore();
  assert.deepEqual(log.at(-1), ['show', 'open']);
});

test('a second session waits until the first is closed', async () => {
  const { log, developer } = setup();
  const a = await developer.open({ id: 'a' });
  let bOpen = false;
  const pending = developer.open({ id: 'b' }).then((s) => { bOpen = true; return s; });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(bOpen, false);
  a.close();
  (await pending).close();
  assert.deepEqual(log.filter((x) => x[0] === 'setImage').map((x) => x[1]), ['a', 'b']);
});

test('two sessions in a row never leave one camera or lens on the other photo', async () => {
  const { engine, log, developer } = setup();
  (await developer.open({ id: 'a', cam: 'Nikon Z8', lens: 'Z 24-70' })).close();
  (await developer.open({ id: 'b' })).close();
  assert.equal(engine.camKey, null);
  assert.deepEqual(log.filter((x) => x[0] === 'lens').at(-1), ['lens', null]);
});

test('a quick session (thumbnails) skips camera, lens and AI', async () => {
  const { engine, log, developer } = setup();
  const s = await developer.open({ id: 'a', cam: 'Nikon Z8', lens: 'Z 24-70' }, { quick: true });
  await s.render(P(), 10, 10);
  s.close();
  assert.equal(engine.camKey, null);
  assert.deepEqual(log.filter((x) => x[0] === 'lens'), [['lens', null]]);
  assert.equal(log.filter((x) => x[0] === 'prepare').length, 0);
});

test('a restore during a session waits until it closes, so the session keeps the engine', async () => {
  const { log, developer } = setup();
  const s = await developer.open({ id: 'b' });
  const restored = developer.restore();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(log.some((x) => x[0] === 'show'), false);
  await s.render(P(1), 4, 2);
  s.close();
  await restored;
  assert.deepEqual(log.at(-1), ['show', 'open']);
});

test('a session closed after a failed render still lets the viewer back', async () => {
  const { log, engine, developer } = setup();
  engine.readPixels = () => { throw new Error('GL lost'); };
  const s = await developer.open({ id: 'b' });
  await assert.rejects(s.render(P(1), 4, 2));
  s.close();
  await developer.restore();
  assert.deepEqual(log.at(-1), ['show', 'open']);
  assert.equal(developer.borrowed, false);
});

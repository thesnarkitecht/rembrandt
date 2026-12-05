import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPhotoStore } from '../src/photo-store.js';

function setup() {
  const rows = new Map();
  const pushed = [], sidecars = [];
  const store = createPhotoStore({
    catalog: { updatePhoto: (id, patch) => rows.set(id, { ...rows.get(id), ...patch }) },
    cloud: { pushPhoto: (rec) => pushed.push({ ...rec }) },
    sidecar: (rec) => sidecars.push(rec.id),
    now: () => 5000,
  });
  return { store, rows, pushed, sidecars, photo: { id: 'p1', key: 'k1', rating: 0, updatedAt: 1000 } };
}

test('a local field never reaches the cloud and does not move updated-at', () => {
  const { store, rows, pushed, sidecars, photo } = setup();
  store.update(photo, { snapshots: [{ id: 's' }], xmpHash: 'abc' });
  assert.deepEqual(rows.get('p1'), { snapshots: [{ id: 's' }], xmpHash: 'abc' });
  assert.equal(photo.xmpHash, 'abc');
  assert.equal(photo.updatedAt, 1000);
  assert.deepEqual(pushed, []);
  assert.deepEqual(sidecars, []);
});

test('a synced field reaches the cloud with a new updated-at', () => {
  const { store, rows, pushed, sidecars, photo } = setup();
  store.update(photo, { edited: true });
  assert.deepEqual(rows.get('p1'), { edited: true, updatedAt: 5000 });
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].edited, true);
  assert.equal(pushed[0].updatedAt, 5000);
  assert.deepEqual(sidecars, []);
});

test('a sidecar field queues the sidecar', () => {
  const { store, pushed, sidecars, photo } = setup();
  store.update(photo, { keywords: ['dog'] });
  assert.deepEqual(sidecars, ['p1']);
  assert.deepEqual(pushed, []);
  store.update(photo, { rating: 4 });
  assert.deepEqual(sidecars, ['p1', 'p1']);
  assert.equal(pushed.length, 1);
});

test('setting a synced field to the value it has is not a change', () => {
  const { store, pushed, photo } = setup();
  store.update(photo, { rating: 0 });
  assert.equal(photo.updatedAt, 1000);
  assert.deepEqual(pushed, []);
});

test('a change from another device is stored, not sent back or written to the sidecar', () => {
  const { store, rows, pushed, sidecars, photo } = setup();
  store.update(photo, { rating: 3, updatedAt: 4000 }, { from: 'remote' });
  assert.deepEqual(rows.get('p1'), { rating: 3, updatedAt: 4000 });
  assert.equal(photo.updatedAt, 4000);
  assert.deepEqual(pushed, []);
  assert.deepEqual(sidecars, []);
});

test('a change read from the sidecar syncs but is not written back over it', () => {
  const { store, pushed, sidecars, photo } = setup();
  store.update(photo, { rating: 5 }, { from: 'sidecar' });
  assert.equal(pushed.length, 1);
  assert.deepEqual(sidecars, []);
});

test('an edit changed in place still counts as a change', () => {
  const { store, pushed, photo } = setup();
  const params = { exposure: 0 };
  store.update(photo, { params });
  params.exposure = 1;   // the editor keeps working on the same object
  photo.updatedAt = 1000;
  store.update(photo, { params });
  assert.equal(pushed.length, 2);
  assert.equal(photo.updatedAt, 5000);
});

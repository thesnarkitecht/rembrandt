// Background jobs across restarts. Each `load()` is a fresh copy of the jobs module, as after a
// restart; localStorage (the browser shim's) carries over between them.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

let n = 0;
const load = () => import(`../src/jobs.js?restart=${++n}`);
const saved = () => JSON.parse(localStorage.getItem('rembrandt:jobs') || '[]');
const settle = () => new Promise((r) => setImmediate(r));
// Midday: outside the night window (1:00–6:00), so "tonight" jobs stay queued.
mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 5, 12, 0).getTime() });

test('a job scheduled for tonight comes back after a restart and runs with the same description', async () => {
  localStorage.clear();
  const a = await load();
  a.defineJob('denoise', { title: (d) => `AI Denoise · ${d.id}`, run: async () => {} });
  a.restoreJobs();
  a.enqueue('denoise', { id: 'p1', strength: 0.4 }, { when: 'tonight' });
  assert.deepEqual(saved(), [{ kind: 'denoise', title: 'AI Denoise · p1', when: 'tonight', desc: { id: 'p1', strength: 0.4 } }]);

  const b = await load();
  const ran = [];
  b.defineJob('denoise', { title: (d) => `AI Denoise · ${d.id}`, run: async (d) => { ran.push(d); } });
  b.restoreJobs();
  const [job] = b.allJobs();
  assert.equal(job.title, 'AI Denoise · p1');
  assert.equal(job.when, 'tonight');
  b.runNow(job.id);
  await settle(); await settle();
  assert.deepEqual(ran, [{ id: 'p1', strength: 0.4 }]);
});

test('a job of a kind this version does not know is kept for the version that does', async () => {
  localStorage.clear();
  localStorage.setItem('rembrandt:jobs', JSON.stringify([{ kind: 'future', title: 'Something new', when: 'away', desc: { x: 1 } }]));
  const a = await load();
  a.defineJob('cull', { title: () => 'Pick the best', run: async () => {} });
  a.restoreJobs();
  a.enqueue('cull', { ids: ['p1'] }, { when: 'tonight' });
  assert.deepEqual(saved().map((j) => j.kind).sort(), ['cull', 'future']);
});

test('a cancelled job does not come back', async () => {
  localStorage.clear();
  const a = await load();
  a.defineJob('merge', { title: () => 'Merge', run: async () => {} });
  a.restoreJobs();
  const job = a.enqueue('merge', { ids: ['p1', 'p2'] }, { when: 'tonight' });
  a.cancelJob(job.id);
  assert.deepEqual(saved(), []);
});

test('a job queued without saying when uses the default, not "never"', async () => {
  localStorage.clear();
  const a = await load();
  a.defineJob('cull', { title: () => 'Pick the best', run: async () => {} });
  a.restoreJobs();
  const job = a.enqueue('cull', { ids: [] }, { when: undefined });
  assert.ok(['now', 'away', 'tonight'].includes(job.when));
});

test('queuing an unknown kind is an error, not a job that can never run', async () => {
  const a = await load();
  assert.throws(() => a.enqueue('nope', {}), /Unknown job kind/);
});

test('a restored job keeps the title it was queued with, even when it can no longer be made', async () => {
  localStorage.clear();
  localStorage.setItem('rembrandt:jobs', JSON.stringify([{ kind: 'denoise', title: 'AI Denoise · beach.dng', when: 'away', desc: { id: 'gone' } }]));
  const a = await load();
  a.defineJob('denoise', { title: () => 'AI Denoise · ', run: async () => {} });
  a.restoreJobs();
  assert.equal(a.allJobs()[0].title, 'AI Denoise · beach.dng');
});

test('an away job waits until the page is hidden', async () => {
  localStorage.clear();
  const a = await load();
  const ran = [];
  a.defineJob('cull', { title: () => 'Pick the best', run: async (d) => { ran.push(d.n); } });
  a.restoreJobs();
  const job = a.enqueue('cull', { n: 1 }, { when: 'away' });
  await settle(); await settle();
  assert.deepEqual(ran, []);
  document.hidden = true;
  try {
    a.reschedule(job.id, 'away');   // a nudge to look again, as the visibility listener gives
    await settle(); await settle();
    assert.deepEqual(ran, [1]);
  } finally { document.hidden = false; }
});

test('a tonight job waits for the night window', async () => {
  localStorage.clear();
  const a = await load();
  const ran = [];
  a.defineJob('cull', { title: () => 'Pick the best', run: async (d) => { ran.push(d.n); } });
  a.restoreJobs();
  const job = a.enqueue('cull', { n: 2 }, { when: 'tonight' });
  await settle(); await settle();
  assert.deepEqual(ran, []);
  mock.timers.setTime(new Date(2026, 11, 6, 2, 0).getTime());
  try {
    a.reschedule(job.id, 'tonight');
    await settle(); await settle();
    assert.deepEqual(ran, [2]);
  } finally { mock.timers.setTime(new Date(2026, 11, 5, 12, 0).getTime()); }
});

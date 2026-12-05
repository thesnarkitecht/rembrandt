// Develop session: renders any photo, with any settings, the way the editor shows it, on the
// editor's engine. While a session is open (and until restore()), the viewer holds still; restore()
// puts the open photo back on the engine.
// Copyright © 2026 the Rembrandt contributors. Licensed under the GNU GPL v3 or later (see LICENSE).
//
// deps: {
//   engine,                              // setImage, setLensProfile, camKey, readPixels
//   viewer: { photo(), show(photo) },    // the photo open in the editor (or null), and putting it back
//   decode(photo, opts),                 // → { src, sample, aspect, camKey, meta, bitmap?, linear? }
//   stats(sample),                       // scene statistics, as the viewer computes them
//   lens(photo, decoded),                // → lens profile: built-in, else Lensfun, else null
//   prepare(work, params),               // AI, faces and background for these settings
//   mats(params, aspect, w, h),          // output matrices for readPixels
// }
export function createDeveloper(deps) {
  let borrowed = false, dirty = false, queue = Promise.resolve();

  async function open(photo, opts = {}) {
    // One session at a time on the shared engine.
    let done;
    const turn = queue;
    queue = new Promise((r) => { done = r; });
    await turn;
    try {
      const engine = deps.engine;
      borrowed = dirty = true;
      const d = await deps.decode(photo, opts);
      await engine.setImage(d.src, d.sample ? deps.stats(d.sample) : {});
      engine.camKey = opts.quick ? null : d.camKey;
      engine.setLensProfile(opts.quick ? null : await deps.lens(photo, d));
      const work = { photo, decoded: d, ai: photo.ai };
      let closed = false;
      const prepare = async (p) => { if (!opts.quick) await deps.prepare(work, p); };
      return {
        aspect: d.aspect, camKey: d.camKey, meta: d.meta, decoded: d,
        prepare,
        async render(p, w, h, v) {
          await prepare(p);
          return deps.engine.readPixels(p, w, h, { ...deps.mats(p, d.aspect, w, h), scale: h / p.geometry.crop.h, cropTest: true, ...v });
        },
        close() {
          if (closed) return;
          closed = true;
          d.bitmap?.close?.();
          done();
        },
      };
    } catch (err) { done(); throw err; }
  }

  // Puts the editor's photo back on the engine if a session used it; the viewer renders again.
  async function restore() {
    const e = deps.viewer.photo();
    if (dirty && e) await deps.viewer.show(e);
    dirty = borrowed = false;
  }

  return { open, restore, get borrowed() { return borrowed; } };
}

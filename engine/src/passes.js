// Rembrandt Engine — host passes.
// Copyright © 2026 the Rembrandt contributors. Licensed under the GNU GPL v3 or later (see LICENSE).
//
// Host applications add their own passes with engine.use(stage, pass):
//   'source': { key(p), run(engine, p, input) }            before PRE, on the lens-corrected source
//   'host':   { key(p, ctx), run(engine, p, ctx, input) }  between MAIN and FINAL, scene-linear
// A pass is active while its key is non-empty, and runs again only when its key changes: the key
// must cover everything its result depends on. `run` returns the target to pass on (or nothing to
// keep its input). Passes run in the order they were added.
export function createPasses() {
  const stages = { source: [], host: [] };
  return {
    use(stage, pass) {
      if (!stages[stage]) throw new Error(`Unknown pass stage: ${stage}`);
      stages[stage].push(pass);
    },
    // Changes whenever any pass of the stage would give a different result; '' when none is active.
    key(stage, p, ctx) {
      const keys = stages[stage].map((x) => x.key(p, ctx) || '');
      return keys.some(Boolean) ? keys.join('\u0001') : '';
    },
    run(stage, engine, p, ctx, input) {
      let cur = input;
      for (const x of stages[stage]) {
        if (!x.key(p, ctx)) continue;
        cur = (stage === 'source' ? x.run(engine, p, cur) : x.run(engine, p, ctx, cur)) || cur;
      }
      return cur;
    },
  };
}

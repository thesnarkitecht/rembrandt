// Edit session: turns a stored edit into a live one (hydrate), and is the one way to replace the
// photo's current edit, so every path (snapshot, preset, undo, edit with words, sync, sidecar,
// catalog import) gets the same history, mask repair, AI, panel, saving and render.
// Snapshots are stored with the photo but kept on this device: see the field policy in photo-store.js.
// Copyright © 2026 the Rembrandt contributors. Licensed under the GNU GPL v3 or later (see LICENSE).
import { clone, deepMerge, setPath } from './util.js';
import { defaultParams } from './params.js';

// Stored edit → live edit for a photo of this aspect. A missing or unknown version gives the defaults.
export function hydrate(stored, aspect) {
  if (stored?.v !== 1) return defaultParams(aspect);
  const p = deepMerge(defaultParams(aspect), clone(stored));
  // Edits made before profiles existed keep the look they were made with (Rembrandt Standard).
  if (!('profile' in stored)) p.profile = 'standard';
  if (!('zones' in stored)) p.zones = 1;
  // “Match my camera” (up to 0.3.36) is now what Camera Matching does.
  if (stored.cameraLook) p.profile = 'camera';
  delete p.cameraLook;
  // Edits from before framing followed the camera's JPEG keep the framing they were made on.
  if (!stored.optics?.profile && stored.optics?.profile !== false) p.optics.profile = 'auto';
  return p;
}

// Undo history of one photo's edit, as JSON snapshots.
export class History {
  constructor(limit = 250) { this.stack = []; this.i = -1; this.limit = limit; }
  reset(state) { this.stack = [JSON.stringify(state)]; this.i = 0; }
  push(state) {
    const s = JSON.stringify(state);
    if (s === this.stack[this.i]) return false;
    this.stack.length = this.i + 1;
    this.stack.push(s);
    if (this.stack.length > this.limit) this.stack.shift();
    this.i = this.stack.length - 1;
    return true;
  }
  undo() { return this.i > 0 ? JSON.parse(this.stack[--this.i]) : null; }
  redo() { return this.i < this.stack.length - 1 ? JSON.parse(this.stack[++this.i]) : null; }
  get canUndo() { return this.i > 0; }
  get canRedo() { return this.i < this.stack.length - 1; }
}

// The open photo's edit. `fx` are the effects a change has on the rest of the app:
// { state (activeMaskId, activeComp), persist(), updateUndo(), rebuildPanel(), refreshPanel(),
//   aiEnsure(), render(), animate(was)? }.
export function createEditSession(fx) {
  const history = new History();
  let params = null;
  const keepMaskValid = (p, pickLast) => {
    if (!pickLast && p.masks.some((m) => m.id === fx.state.activeMaskId)) return;
    fx.state.activeMaskId = p.masks[p.masks.length - 1]?.id || null;
    fx.state.activeComp = 0;
  };
  const s = {
    history,
    get params() { return params; },
    // Slider moves and other in-place changes; commit() when they settle.
    set params(p) { params = p; },
    set(path, v) { if (params) setPath(params, path, v); },
    // A newly opened photo (or none): fresh history, its last mask selected.
    open(p) {
      params = p;
      if (p) { keepMaskValid(p, true); history.reset(p); }
      fx.updateUndo();
    },
    // After a change settles: one Undo step, saved.
    commit() {
      if (params && history.push(params)) { fx.persist(); fx.updateUndo(); }
    },
    // Replaces the whole edit.
    //   history 'push': an edit made here (one Undo step, saved).
    //   history 'reset': an edit that arrived from storage (another device, a sidecar, an import);
    //     already saved, and Undo can't go back past it.
    //   history 'keep': undo/redo moved the history itself; saved.
    replace(next, { history: h = 'push', panel = 'rebuild', animate = false } = {}) {
      const was = params;
      params = next;
      keepMaskValid(next, false);
      if (h === 'push') { if (history.push(next)) fx.persist(); }
      else if (h === 'reset') history.reset(next);
      else fx.persist();
      fx.updateUndo();
      if (panel === 'rebuild') fx.rebuildPanel(); else fx.refreshPanel();
      fx.aiEnsure();
      if (animate && was) fx.animate?.(was);
      fx.render();
    },
    undo() { const p = history.undo(); if (p) s.replace(p, { history: 'keep' }); return !!p; },
    redo() { const p = history.redo(); if (p) s.replace(p, { history: 'keep' }); return !!p; },
  };
  return s;
}

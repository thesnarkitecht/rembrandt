// Where the app is running: browser or desktop app, touch or mouse.
// Sets <html data-app="desktop|web"> and data-touch so CSS can adapt too.
export const isTauri = !!window.__TAURI_INTERNALS__;
export const isTouch = matchMedia('(pointer: coarse)').matches;
export const isNarrow = () => matchMedia('(max-width: 860px)').matches;

document.documentElement.dataset.app = isTauri ? 'desktop' : 'web';
if (isTouch) document.documentElement.dataset.touch = '';

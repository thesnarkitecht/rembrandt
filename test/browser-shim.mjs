// Minimal browser globals so app modules can be imported under `node --test`.
const store = new Map();
const noop = () => {};
const elem = () => new Proxy(function () {}, { get: (t, k) => (k === 'dataset' || k === 'style' ? {} : k === Symbol.toPrimitive ? () => '' : elem()), apply: () => elem(), set: () => true });
globalThis.window ??= globalThis;
globalThis.navigator ??= { userAgent: 'node', maxTouchPoints: 0 };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener: noop, removeEventListener: noop });
globalThis.localStorage ??= { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear() };
globalThis.document ??= { documentElement: { dataset: {}, style: {} }, hidden: false, addEventListener: noop, removeEventListener: noop, createElement: elem, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: elem(), head: elem() };
globalThis.location ??= { href: 'http://localhost/', origin: 'http://localhost', search: '', hash: '', protocol: 'http:', hostname: 'localhost' };
globalThis.addEventListener ??= noop;

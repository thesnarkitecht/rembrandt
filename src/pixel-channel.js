// The pixel channel: RAW develops, camera previews, Generative Remove and Content Credentials signing.
// The desktop app does these natively over a private loopback channel (src-tauri/src/pixels.rs);
// browsers develop RAWs with LibRaw in WebAssembly workers. The native replies' byte format is
// defined in src-tauri/src/wire.rs and read here (parseRawReply, parsePreviewReply); both sides are
// tested against the same files in test/fixtures.
// Copyright © 2026 the Rembrandt contributors. Licensed under the GNU GPL v3 or later (see LICENSE).
import { RAW_EV } from '../engine/src/color.js';

// Bytes a caller already read into `file.bytes` (an ArrayBuffer). Not Blob.prototype.bytes(), the
// method every File has in Safari, the Mac and Linux apps (WebKit) and Firefox.
export const readBytes = (file) => (file.bytes instanceof ArrayBuffer ? file.bytes : null);

// ------------------------------------------------------------------ wire format

const RAW_MAGIC = 0x314e524c;       // "LRN1"
const PREVIEW_MAGIC = 0x3150524c;   // "LRP1"

// A RAW develop: "LRN1", width, height, preview width, height, meta JSON length (u32 little-endian
// each), the meta JSON padded to 4 bytes, the preview (RGBA, 8-bit), then the image (RGBA half
// floats). → { w, h, meta, preview: { data, w, h } | null, data (Uint16Array) }.
export function parseRawReply(buf) {
  const dv = new DataView(buf);
  if (buf.byteLength < 24 || dv.getUint32(0, true) !== RAW_MAGIC) throw new Error('unexpected reply from the native decoder');
  const [w, h, pw, ph, ml] = [4, 8, 12, 16, 20].map((o) => dv.getUint32(o, true));
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 24, ml)));
  let at = 24 + ml + ((4 - (ml % 4)) % 4);
  // Its own copy: the preview outlives this develop (a full-size one reuses the half-size preview).
  const preview = pw ? { data: new Uint8ClampedArray(buf, at, pw * ph * 4).slice(), w: pw, h: ph } : null;
  at += pw * ph * 4;
  return { w, h, meta, preview, data: new Uint16Array(buf, at, w * h * 4) };
}

// The camera's embedded preview: "LRP1", width, height, EXIF orientation, the full-size preview's
// width and height (u32 little-endian each), then RGBA, 8-bit. → { rgba, w, h, orientation, fullW,
// fullH }, or null when it isn't one.
export function parsePreviewReply(buf) {
  const dv = new DataView(buf);
  if (buf.byteLength < 24 || dv.getUint32(0, true) !== PREVIEW_MAGIC) return null;
  const [w, h, orientation, fullW, fullH] = [4, 8, 12, 16, 20].map((at) => dv.getUint32(at, true));
  return { rgba: new Uint8ClampedArray(buf, 24, w * h * 4), w, h, orientation, fullW, fullH };
}

// ------------------------------------------------------------------ LibRaw (WebAssembly)

// Decoders in their own workers with their own queues ("lanes"): quick half-size develops of the photo
// being opened (about a second) never wait behind a full-size one (several seconds, for zooming in and
// exports) or behind background work (learning a camera, merges). Within a lane, decodes run one at a
// time so memory stays bounded, and a decoder idle for IDLE_MS is shut down: LibRaw's WebAssembly
// memory never shrinks, and a full-size decode grows it by hundreds of megabytes.
const IDLE_MS = 20000;
let seq = 0;
const lanes = {};
function lane(name) {
  if (lanes[name]) return lanes[name];
  const L = { worker: null, waiting: new Map(), queue: Promise.resolve(), idle: 0 };
  L.get = () => {
    clearTimeout(L.idle);
    if (L.worker) return L.worker;
    L.worker = new Worker(new URL('./raw-worker.js', import.meta.url), { type: 'module' });
    L.worker.onmessage = ({ data }) => {
      const p = L.waiting.get(data.id);
      if (!p) return;
      L.waiting.delete(data.id);
      data.ok ? p.resolve(data) : p.reject(new Error(data.error));
      if (!L.waiting.size) L.idle = setTimeout(() => { if (!L.waiting.size && L.worker) { L.worker.terminate(); L.worker = null; } }, IDLE_MS);
    };
    L.worker.onerror = (e) => {
      for (const p of L.waiting.values()) p.reject(new Error(e.message || 'RAW decoder failed to start'));
      L.waiting.clear();
      L.worker = null;
    };
    return L.worker;
  };
  return (lanes[name] = L);
}

// The desktop app develops RAWs in native code on every core (src-tauri/src/raw.rs): several times
// faster than WebAssembly, with the same result. Browsers use the WebAssembly worker below.
let nativeRaw = !!globalThis.__TAURI_INTERNALS__ && !/Android|iPhone|iPad/.test(globalThis.navigator?.userAgent || '');
// Big buffers travel over the app's private loopback channel (src-tauri/src/pixels.rs), many times
// faster than Tauri's IPC; IPC remains for when the channel isn't there.
let pixels;
const pixelServer = () => (pixels ||= globalThis.__TAURI_INTERNALS__.invoke('pixels_server').catch(() => null));
// A photo on disk the desktop app may read (in a synced folder, or opened with the app), over the
// loopback channel: much faster than the read_file command for big files. Null when unavailable.
export async function readNativeFile(path) {
  if (!globalThis.__TAURI_INTERNALS__) return null;
  const server = await pixelServer();
  if (!server) return null;
  try {
    const r = await fetch(`http://127.0.0.1:${server.port}/file?key=${server.key}&${new URLSearchParams({ path })}`);
    return r.ok ? await r.arrayBuffer() : null;
  } catch { return null; }
}

// The native side keeps the last few files it was sent (by this id), so a photo's second develop
// doesn't send the file again.
const fileIds = new WeakMap(), sent = new Set();
const fileId = (file) => { if (!fileIds.has(file)) fileIds.set(file, crypto.randomUUID()); return fileIds.get(file); };
// POSTs a file to the loopback channel (`path`: /raw or /preview), sending its bytes only when the
// native side doesn't have them yet. The reply ({ buf, headers }), or null when the channel isn't
// reachable here (it is then not tried again).
async function nativePost(file, buffer, path, q) {
  const server = await pixelServer();
  if (!server) return null;
  const id = fileId(file);
  // text/plain keeps it a simple request (no CORS preflight); the body is the file's bytes.
  const post = (body) => fetch(`http://127.0.0.1:${server.port}${path}?key=${server.key}&file=${id}&${new URLSearchParams(q)}`,
    { method: 'POST', headers: { 'content-type': 'text/plain' }, body });
  let r;
  try {
    r = await post(sent.has(id) ? new ArrayBuffer(0) : await buffer());
    if (r.status === 409) r = await post(await buffer());
  } catch {
    pixels = Promise.resolve(null);
    return null;
  }
  if (!r.ok) throw new Error((await r.text()) || `native decoder answered ${r.status}`);
  sent.add(id);
  return { buf: await r.arrayBuffer(), headers: r.headers };
}

// The camera's JPEG inside a RAW, decoded natively at a reduced size (long edge at least `long`):
// see parsePreviewReply; null where there's no native side or no JPEG preview.
export async function nativePreview(file, long) {
  if (!nativeRaw) return null;
  const buf = (await nativePost(file, async () => readBytes(file)?.slice(0) || file.arrayBuffer(), '/preview', { long }).catch(() => null))?.buf;
  return buf ? parsePreviewReply(buf) : null;
}

// Generative Remove in the desktop app's native ONNX Runtime (src-tauri/src/inpaint.rs): `planar` RGB
// bytes and `mask` (0 = fill), w × h → the filled image, planar; null where there's no native version
// (then not asked again).
let nativeFill = !!globalThis.__TAURI_INTERNALS__ && !/Android|iPhone|iPad/.test(globalThis.navigator?.userAgent || '');
export async function nativeInpaint(planar, mask, w, h) {
  if (!nativeFill) return null;
  const server = await pixelServer();
  if (!server) { nativeFill = false; return null; }
  const body = new Uint8Array(planar.length + mask.length);
  body.set(planar); body.set(mask, planar.length);
  const r = await fetch(`http://127.0.0.1:${server.port}/inpaint?key=${server.key}&w=${w}&h=${h}`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body }).catch(() => null);
  if (!r || r.status === 404) { nativeFill = false; return null; }
  if (!r.ok) throw new Error(await r.text());
  return new Uint8Array(await r.arrayBuffer());
}
export async function nativeInpaintWarm() {
  if (!nativeFill) return false;
  const server = await pixelServer();
  if (!server) return false;
  const r = await fetch(`http://127.0.0.1:${server.port}/inpaint-warm?key=${server.key}`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '' }).catch(() => null);
  if (!r || r.status === 404) { nativeFill = false; return false; }
  return true;
}

// Signs an exported file with Content Credentials (src/credentials.js): the signed bytes, or null
// where there's no desktop app.
export async function nativeSign(bytes, mime, manifest) {
  if (!globalThis.__TAURI_INTERNALS__) return null;
  const server = await pixelServer();
  if (!server) return null;
  const m = new TextEncoder().encode(manifest), body = new Uint8Array(4 + m.length + bytes.length);
  new DataView(body.buffer).setUint32(0, m.length, true);
  body.set(m, 4); body.set(bytes, 4 + m.length);
  const r = await fetch(`http://127.0.0.1:${server.port}/sign?key=${server.key}&${new URLSearchParams({ mime })}`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body });
  if (!r.ok) throw new Error(`Content Credentials: ${await r.text()}`);
  return new Uint8Array(await r.arrayBuffer());
}

// Develops a RAW ahead, in the background, into the native side's disk cache (at half size: the
// cache holds a few hundred of those), so it opens without LibRaw. True when done, false when this
// photo couldn't be developed, null where there's no native side.
export async function developAhead(file, quality) {
  if (!nativeRaw) return null;
  try {
    const r = await nativePost(file, async () => readBytes(file)?.slice(0) || file.arrayBuffer(), '/raw', { quality, half: 1, preview: 1, long: 0, store: 1 });
    return r ? true : null;
  } catch { return false; }
}

// Photos developed before come from the native side's disk cache (src-tauri/src/devcache.rs), and
// a half-size request may get the stored full-size develop instead (`half` in the result says which).
async function decodeNative(file, buffer, { quality, half, preview, long }) {
  const t0 = performance.now();
  const q = { quality, half: half ? 1 : 0, preview: preview ? 1 : 0, long: long || 0, upgrade: half ? 1 : 0 };
  const reply = await nativePost(file, buffer, '/raw', q);
  let buf = reply?.buf, cached = false;
  if (reply) { half = reply.headers.get('x-half') !== '0' && !!half; cached = reply.headers.get('x-cached') === '1'; }
  else {
    const reply = await globalThis.__TAURI_INTERNALS__.invoke('raw_decode', new Uint8Array(await buffer()), {
      headers: { 'x-quality': String(quality), 'x-half': String(q.half), 'x-preview': String(q.preview), 'x-long': String(q.long) },
    });
    buf = reply instanceof ArrayBuffer ? reply : new Uint8Array(reply).buffer;
  }
  const { w, h, meta, preview: pv, data } = parseRawReply(buf);
  if (!(meta.baselineExposure > -20 && meta.baselineExposure < 20)) meta.baselineExposure = 0;
  meta.decodeMs = Math.round(performance.now() - t0);
  meta.native = true;
  if (cached) meta.timing = { cached: true };
  else if (meta.timing) meta.timing.transfer = meta.decodeMs - meta.timing.libraw - meta.timing.preview - meta.timing.convert;
  return { ok: true, half: !!half, w, h, meta, gain: 2 ** (RAW_EV + meta.baselineExposure), data, preview: pv };
}

// Demosaic of a camera RAW with LibRaw. Resolves {w, h, data (RGBA half floats), gain, meta, preview,
// half}. `half: 1` decodes at half size without demosaicing (each 2 × 2 sensor block is one pixel):
// about five times faster, and still larger than the editor's on-screen working size.
export function decodeRawLinear(file, { quality = 3, half = 0, background = false, preview = true, long = 0 } = {}) {
  const L = lane(background ? 'background' : half ? 'quick' : 'full');
  const run = async () => {
    const read = () => readBytes(file)?.slice(0) || file.arrayBuffer();
    if (nativeRaw) {
      try {
        return await decodeNative(file, read, { quality, half, preview, long });
      } catch (e) {
        // Fall back to WebAssembly (the same result, slower). A file LibRaw rejects only falls back on
        // its own; anything else means the native path is broken here, so it stays off.
        console.warn('native RAW decode', e);
        if (!/data|format|corrupt|unsupported|unknown/i.test(String(e))) nativeRaw = false;
      }
    }
    const buffer = await read();
    const w = L.get();
    const id = ++seq;
    const r = await new Promise((resolve, reject) => {
      L.waiting.set(id, { resolve, reject });
      w.postMessage({ id, buffer, quality, half, preview, long }, [buffer]);
    });
    r.half = !!half;
    return r;
  };
  const p = L.queue.then(run, run);
  L.queue = p.catch(() => {});
  return p;
}

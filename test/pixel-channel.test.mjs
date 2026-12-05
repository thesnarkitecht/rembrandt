// The native pixel replies, against golden files written from the format description (see
// test/fixtures and src-tauri/src/wire.rs, whose tests produce the same bytes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRawReply, parsePreviewReply } from '../src/pixel-channel.js';

const fixture = (name) => { const b = readFileSync(new URL(`./fixtures/${name}`, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

test('a RAW reply gives its size, metadata, preview and half-float image', () => {
  const r = parseRawReply(fixture('raw-reply.lrn'));
  assert.equal(r.w, 2);
  assert.equal(r.h, 1);
  assert.deepEqual(r.meta, { make: 'Test', baselineExposure: 0.5 });
  assert.deepEqual({ w: r.preview.w, h: r.preview.h, data: [...r.preview.data] }, { w: 1, h: 1, data: [10, 20, 30, 255] });
  assert.deepEqual([...r.data], [0x3c00, 0x3800, 0x3400, 0x3c00, 0x0000, 0x4000, 0x4200, 0x3c00]);
});

test('a preview reply gives its size, orientation and the full-size preview\'s size', () => {
  const r = parsePreviewReply(fixture('preview-reply.lrp'));
  assert.deepEqual({ w: r.w, h: r.h, orientation: r.orientation, fullW: r.fullW, fullH: r.fullH }, { w: 2, h: 1, orientation: 6, fullW: 6000, fullH: 4000 });
  assert.deepEqual([...r.rgba], [1, 2, 3, 255, 4, 5, 6, 255]);
});

test('a reply that is not in the format is rejected', () => {
  assert.throws(() => parseRawReply(fixture('preview-reply.lrp')), /unexpected reply/);
  assert.equal(parsePreviewReply(fixture('raw-reply.lrn')), null);
});

test('a RAW develop is brightened by the base look plus the camera\'s baseline exposure', async () => {
  const { rawGain } = await import('../engine/src/color.js');
  const { meta } = parseRawReply(fixture('raw-reply.lrn'));
  assert.equal(rawGain(meta), 2 ** 1.9);   // RAW_EV 1.4 + baseline 0.5
  const wild = { baselineExposure: 99 };
  assert.equal(rawGain(wild), 2 ** 1.4);   // nonsense is ignored
  assert.equal(wild.baselineExposure, 0);
});

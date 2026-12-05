//! The byte format of the native pixel replies, read by src/pixel-channel.js (parseRawReply,
//! parsePreviewReply). Both sides are tested against the files in test/fixtures. Only std, so the
//! tests run on their own: `rustc --edition 2021 --test src-tauri/src/wire.rs -o wire && ./wire`.
// Copyright © 2026 the Rembrandt contributors. Licensed under the GNU GPL v3 or later (see LICENSE).

const RAW_MAGIC: &[u8; 4] = b"LRN1";
const PREVIEW_MAGIC: &[u8; 4] = b"LRP1";

fn pad4(n: usize) -> usize {
    (4 - n % 4) % 4
}

fn put_u32s(out: &mut [u8], values: &[usize]) {
    for (i, v) in values.iter().enumerate() {
        out[4 + i * 4..8 + i * 4].copy_from_slice(&(*v as u32).to_le_bytes());
    }
}

/// A RAW develop reply, little-endian, every part starting on a 4-byte boundary: "LRN1", image width,
/// height, preview width, height (u32 each), meta JSON length (u32), the meta JSON (padded), the
/// preview (RGBA, 8-bit), then room for the image (RGBA half floats, `w * h * 8` bytes, zeroed).
/// Returns the reply and where the image starts.
pub fn raw_reply(w: usize, h: usize, pw: usize, ph: usize, meta: &[u8], preview: &[u8]) -> (Vec<u8>, usize) {
    let head = 24 + meta.len() + pad4(meta.len());
    let at = head + preview.len();
    let mut out = vec![0u8; at + w * h * 8];
    out[0..4].copy_from_slice(RAW_MAGIC);
    put_u32s(&mut out, &[w, h, pw, ph, meta.len()]);
    out[24..24 + meta.len()].copy_from_slice(meta);
    out[head..at].copy_from_slice(preview);
    (out, at)
}

/// The header of a RAW develop reply: [w, h, preview w, preview h, meta length].
pub fn raw_header(b: &[u8]) -> Option<[usize; 5]> {
    if b.len() < 24 || &b[0..4] != RAW_MAGIC {
        return None;
    }
    let n = |i: usize| u32::from_le_bytes(b[4 + i * 4..8 + i * 4].try_into().unwrap()) as usize;
    Some([n(0), n(1), n(2), n(3), n(4)])
}

/// An embedded preview reply: "LRP1", width, height, EXIF orientation (1, 3, 6 or 8), the full-size
/// preview's width and height (u32 little-endian each), then room for the RGBA, 8-bit (zeroed).
pub fn preview_reply(w: usize, h: usize, orientation: u32, full_w: usize, full_h: usize) -> Vec<u8> {
    let mut out = vec![0u8; 24 + w * h * 4];
    out[0..4].copy_from_slice(PREVIEW_MAGIC);
    put_u32s(&mut out, &[w, h, orientation as usize, full_w, full_h]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raw_reply_matches_the_fixture() {
        let meta = br#"{"make":"Test","baselineExposure":0.5}"#;
        let (mut out, at) = raw_reply(2, 1, 1, 1, meta, &[10, 20, 30, 255]);
        for (i, v) in [0x3c00u16, 0x3800, 0x3400, 0x3c00, 0x0000, 0x4000, 0x4200, 0x3c00].iter().enumerate() {
            out[at + i * 2..at + i * 2 + 2].copy_from_slice(&v.to_le_bytes());
        }
        assert_eq!(out, include_bytes!("../../test/fixtures/raw-reply.lrn"));
        assert_eq!(raw_header(&out), Some([2, 1, 1, 1, meta.len()]));
    }

    #[test]
    fn preview_reply_matches_the_fixture() {
        let mut out = preview_reply(2, 1, 6, 6000, 4000);
        out[24..].copy_from_slice(&[1, 2, 3, 255, 4, 5, 6, 255]);
        assert_eq!(out, include_bytes!("../../test/fixtures/preview-reply.lrp"));
    }

    #[test]
    fn raw_header_rejects_other_replies() {
        assert_eq!(raw_header(include_bytes!("../../test/fixtures/preview-reply.lrp")), None);
        assert_eq!(raw_header(b"LRN1"), None);
    }
}

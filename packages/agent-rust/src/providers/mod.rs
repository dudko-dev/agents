//! The providers, straight over HTTP: OpenAI-compatible Chat Completions, Anthropic Messages and
//! Google Gemini. `registry` turns a [`registry::ProviderModelSpec`] into a model.

pub mod anthropic;
pub mod aws_credentials;
pub mod aws_process;
pub mod bedrock;
pub mod google;
pub mod http_util;
pub mod openai_compatible;
pub mod reasoning;
pub mod registry;
pub mod tables;

use crate::llm::model::{ToolContentPart, ToolFileData};

/// `type/subtype`, a subtype that is not `*` (the AI SDK's `isFullMediaType`). A tool result's
/// file part without one gets its subtype from its bytes ([`resolve_full_media_type`]).
pub(crate) fn is_full_media_type(media_type: &str) -> bool {
    match media_type.split_once('/') {
        Some((top, sub)) => !top.is_empty() && !sub.is_empty() && sub != "*",
        None => false,
    }
}

/// The top-level type of a media type (`image` of `image/png`).
pub(crate) fn top_level_media_type(media_type: &str) -> &str {
    media_type.split('/').next().unwrap_or(media_type)
}

/// A file part's media type in full (the AI SDK's `resolveFullMediaType`): a full one as it is;
/// otherwise (`image/*`, `audio`) the subtype sniffed from the part's inline bytes with the
/// signature table of its top-level type. `None` when there are no inline bytes or nothing
/// matches - where the AI SDK throws `UnsupportedFunctionalityError`, the part is left out here.
pub(crate) fn resolve_full_media_type(media_type: &str, data: &ToolFileData) -> Option<String> {
    if is_full_media_type(media_type) {
        return Some(media_type.to_string());
    }
    match data {
        ToolFileData::Base64(b64) => {
            media_sniff::detect_media_type(b64, top_level_media_type(media_type)).map(String::from)
        }
        ToolFileData::Url(_) => None,
    }
}

/// The AI SDK's `detect-media-type.ts` (`@ai-sdk/provider-utils`), table for table: COPIES of
/// its signatures - update them from there, never from memory.
pub(crate) mod media_sniff {
    use base64::Engine;
    use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};

    /// A signature: the media type and its leading bytes (`None`: any byte).
    type Signature = (&'static str, &'static [Option<u8>]);

    macro_rules! sig {
        ($media:literal, [$($b:tt),* $(,)?]) => {
            ($media, &[$(sig!(@byte $b)),*])
        };
        (@byte _) => { None };
        (@byte $b:literal) => { Some($b) };
    }

    const IMAGE: &[Signature] = &[
        sig!("image/gif", [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]),
        sig!("image/gif", [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]),
        sig!("image/png", [0x89, 0x50, 0x4e, 0x47]),
        sig!("image/jpeg", [0xff, 0xd8]),
        sig!(
            "image/webp",
            [0x52, 0x49, 0x46, 0x46, _, _, _, _, 0x57, 0x45, 0x42, 0x50]
        ),
        sig!(
            "image/bmp",
            [0x42, 0x4d, _, _, _, _, 0x00, 0x00, 0x00, 0x00]
        ),
        sig!("image/tiff", [0x49, 0x49, 0x2a, 0x00]),
        sig!("image/tiff", [0x4d, 0x4d, 0x00, 0x2a]),
        sig!(
            "image/avif",
            [
                0x00,
                0x00,
                0x00,
                _,
                0x66,
                0x74,
                0x79,
                0x70,
                0x61,
                0x76,
                0x69,
                0x66
            ]
        ),
        sig!(
            "image/heic",
            [
                0x00,
                0x00,
                0x00,
                _,
                0x66,
                0x74,
                0x79,
                0x70,
                0x68,
                0x65,
                0x69,
                0x63
            ]
        ),
    ];

    const DOCUMENT: &[Signature] = &[sig!("application/pdf", [0x25, 0x50, 0x44, 0x46])];

    const AUDIO: &[Signature] = &[
        sig!("audio/aac", [0xff, 0xf0]),
        sig!("audio/aac", [0xff, 0xf1]),
        sig!("audio/aac", [0xff, 0xf8]),
        sig!("audio/aac", [0xff, 0xf9]),
        sig!("audio/mpeg", [0xff, 0xfb]),
        sig!("audio/mpeg", [0xff, 0xfa]),
        sig!("audio/mpeg", [0xff, 0xf3]),
        sig!("audio/mpeg", [0xff, 0xf2]),
        sig!("audio/mpeg", [0xff, 0xe3]),
        sig!("audio/mpeg", [0xff, 0xe2]),
        sig!(
            "audio/wav",
            [0x52, 0x49, 0x46, 0x46, _, _, _, _, 0x57, 0x41, 0x56, 0x45]
        ),
        sig!("audio/ogg", [0x4f, 0x67, 0x67, 0x53]),
        sig!("audio/flac", [0x66, 0x4c, 0x61, 0x43]),
        sig!("audio/aac", [0x40, 0x15, 0x00, 0x00]),
        sig!("audio/webm", [0x1a, 0x45, 0xdf, 0xa3]),
        // Last: MP4 containers (`ftyp`) under `audio/*`.
        sig!("audio/mp4", [0x00, 0x00, 0x00, _, 0x66, 0x74, 0x79, 0x70]),
    ];

    const VIDEO: &[Signature] = &[
        sig!("video/mp4", [0x00, 0x00, 0x00, _, 0x66, 0x74, 0x79, 0x70]),
        sig!("video/webm", [0x1a, 0x45, 0xdf, 0xa3]),
        sig!(
            "video/quicktime",
            [0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74]
        ),
        sig!("video/x-msvideo", [0x52, 0x49, 0x46, 0x46]),
    ];

    /// The bytes looked at without an ID3 tag.
    const DEFAULT_SNIFF_BYTES: usize = 18;
    /// The longest signature above.
    const MAX_SIGNATURE_BYTES: usize = 12;
    /// The largest ID3v2 tag skipped to reach the audio frame (header + body).
    pub(crate) const MAX_ID3_TAG_BYTES: usize = 128 * 1024;
    /// The most ever decoded: the tag and room for the signature after it.
    pub(crate) const ID3_SCAN_BYTES: usize = MAX_ID3_TAG_BYTES + MAX_SIGNATURE_BYTES;

    /// `atob` after the AI SDK's `-` -> `+`, `_` -> `/`: padding optional, trailing bits ignored.
    const LENIENT: GeneralPurpose = GeneralPurpose::new(
        &base64::alphabet::STANDARD,
        GeneralPurposeConfig::new()
            .with_decode_allow_trailing_bits(true)
            .with_decode_padding_mode(DecodePaddingMode::Indifferent),
    );

    /// The first `max_bytes` bytes of a base64 text: only whole 4-character groups of its front
    /// are decoded, never the whole text. A text that is not base64 there gives `None`.
    fn decode_prefix(b64: &str, max_bytes: usize) -> Option<Vec<u8>> {
        let max_chars = max_bytes.div_ceil(3) * 4;
        let front: String = b64
            .chars()
            .take(max_chars)
            .map(|c| match c {
                '-' => '+',
                '_' => '/',
                c => c,
            })
            .collect();
        let mut bytes = LENIENT.decode(front).ok()?;
        bytes.truncate(max_bytes);
        Some(bytes)
    }

    fn has_id3(bytes: &[u8]) -> bool {
        bytes.len() > 10 && bytes.starts_with(b"ID3")
    }

    /// The bytes after an ID3v2 tag (its size: four 7-bit bytes, plus the 10-byte header).
    fn strip_id3(bytes: &[u8]) -> &[u8] {
        let size = ((bytes[6] as usize & 0x7f) << 21)
            | ((bytes[7] as usize & 0x7f) << 14)
            | ((bytes[8] as usize & 0x7f) << 7)
            | (bytes[9] as usize & 0x7f);
        bytes.get(size + 10..).unwrap_or(&[])
    }

    fn by_signatures(b64: &str, tables: &[&[Signature]]) -> Option<&'static str> {
        let mut bytes = decode_prefix(b64, DEFAULT_SNIFF_BYTES)?;
        if has_id3(&bytes) {
            let scanned = decode_prefix(b64, ID3_SCAN_BYTES)?;
            bytes = strip_id3(&scanned).to_vec();
        }
        tables
            .iter()
            .flat_map(|t| t.iter())
            .find(|(_, prefix)| {
                bytes.len() >= prefix.len()
                    && prefix
                        .iter()
                        .zip(&bytes)
                        .all(|(want, got)| want.is_none_or(|w| w == *got))
            })
            .map(|(media, _)| *media)
    }

    /// The media type of base64 bytes under one top-level type (`image`, `audio`, `video`,
    /// `application`); `None` for any other top-level type or when no signature matches.
    pub(crate) fn detect_media_type(b64: &str, top_level: &str) -> Option<&'static str> {
        let table: &[Signature] = match top_level {
            "image" => IMAGE,
            "audio" => AUDIO,
            "video" => VIDEO,
            "application" => DOCUMENT,
            _ => return None,
        };
        by_signatures(b64, &[table])
    }
}

/// A tool result's `content` parts as Anthropic's `tool_result` blocks (`@ai-sdk/anthropic`):
/// text, a picture (base64 or a URL), a PDF as a document; a part it cannot carry is left out.
pub(crate) fn anthropic_tool_content(parts: &[ToolContentPart]) -> Vec<serde_json::Value> {
    use serde_json::json;
    parts
        .iter()
        .filter_map(|part| match part {
            ToolContentPart::Text(text) => Some(json!({"type": "text", "text": text})),
            ToolContentPart::File {
                media_type, data, ..
            } => {
                let image = top_level_media_type(media_type) == "image";
                match data {
                    ToolFileData::Url(url) => Some(json!({
                        "type": if image { "image" } else { "document" },
                        "source": {"type": "url", "url": url},
                    })),
                    ToolFileData::Base64(b64) => {
                        // `image/*` or `application/*`: the subtype from the bytes.
                        let full = resolve_full_media_type(media_type, data)?;
                        if image {
                            Some(json!({
                                "type": "image",
                                "source": {"type": "base64", "media_type": full, "data": b64},
                            }))
                        } else if full == "application/pdf" {
                            Some(json!({
                                "type": "document",
                                "source": {"type": "base64", "media_type": "application/pdf", "data": b64},
                            }))
                        } else {
                            None
                        }
                    }
                }
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::media_sniff::{ID3_SCAN_BYTES, MAX_ID3_TAG_BYTES, detect_media_type};
    use super::*;
    use base64::Engine;
    use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};

    fn b64(bytes: &[u8]) -> String {
        STANDARD.encode(bytes)
    }

    /// Bytes that start with `prefix` and go on with zeros to `len`.
    fn bytes(prefix: &[u8], len: usize) -> Vec<u8> {
        let mut out = prefix.to_vec();
        out.resize(len.max(prefix.len()), 0);
        out
    }

    #[test]
    fn a_full_media_type_is_kept_and_a_wildcard_is_sniffed_from_inline_bytes_only() {
        let png = ToolFileData::Base64(b64(&bytes(&[0x89, 0x50, 0x4e, 0x47], 20)));
        assert_eq!(
            resolve_full_media_type("image/x-mine", &png).as_deref(),
            Some("image/x-mine")
        );
        for wildcard in ["image/*", "image", "image/"] {
            assert_eq!(
                resolve_full_media_type(wildcard, &png).as_deref(),
                Some("image/png"),
                "{wildcard}"
            );
        }
        // A URL has no bytes here: nothing is fetched to look at.
        let url = ToolFileData::Url("https://example.com/a.png".into());
        assert_eq!(resolve_full_media_type("image/*", &url), None);
        assert_eq!(
            resolve_full_media_type("image/png", &url).as_deref(),
            Some("image/png")
        );
        // Only the table of its own top-level type: PNG bytes are no audio, text has no table.
        assert_eq!(resolve_full_media_type("audio/*", &png), None);
        assert_eq!(resolve_full_media_type("text/*", &png), None);
        assert_eq!(resolve_full_media_type("*/*", &png), None);
        // Bytes no signature matches, and text that is not base64.
        let zeros = ToolFileData::Base64(b64(&[0; 24]));
        assert_eq!(resolve_full_media_type("image/*", &zeros), None);
        let junk = ToolFileData::Base64("%%%%not base64%%%%".into());
        assert_eq!(resolve_full_media_type("image/*", &junk), None);
    }

    #[test]
    fn every_signature_of_the_ai_sdk_tables_is_detected_under_its_top_level_type() {
        let cases: &[(&str, &[u8], &str)] = &[
            ("image", b"GIF87a", "image/gif"),
            ("image", b"GIF89a", "image/gif"),
            ("image", &[0x89, 0x50, 0x4e, 0x47], "image/png"),
            ("image", &[0xff, 0xd8], "image/jpeg"),
            ("image", b"RIFF\x10\x00\x00\x00WEBP", "image/webp"),
            ("image", b"BM\x10\x00\x00\x00\x00\x00\x00\x00", "image/bmp"),
            ("image", b"II*\x00", "image/tiff"),
            ("image", b"MM\x00*", "image/tiff"),
            ("image", b"\x00\x00\x00\x1cftypavif", "image/avif"),
            ("image", b"\x00\x00\x00\x18ftypheic", "image/heic"),
            ("application", b"%PDF-1.7", "application/pdf"),
            ("audio", &[0xff, 0xf1], "audio/aac"),
            ("audio", &[0xff, 0xf9], "audio/aac"),
            ("audio", &[0x40, 0x15, 0x00, 0x00], "audio/aac"),
            ("audio", &[0xff, 0xfb], "audio/mpeg"),
            ("audio", &[0xff, 0xe2], "audio/mpeg"),
            ("audio", b"RIFF\x10\x00\x00\x00WAVE", "audio/wav"),
            ("audio", b"OggS", "audio/ogg"),
            ("audio", b"fLaC", "audio/flac"),
            ("audio", &[0x1a, 0x45, 0xdf, 0xa3], "audio/webm"),
            ("audio", b"\x00\x00\x00\x20ftypM4A ", "audio/mp4"),
            ("video", b"\x00\x00\x00\x20ftypisom", "video/mp4"),
            ("video", &[0x1a, 0x45, 0xdf, 0xa3], "video/webm"),
            // `ftypqt` comes after the generic `ftyp` row: an MP4 to the AI SDK too.
            ("video", b"\x00\x00\x00\x14ftypqt  ", "video/mp4"),
            ("video", b"RIFF\x10\x00\x00\x00AVI ", "video/x-msvideo"),
        ];
        for (top, prefix, want) in cases {
            assert_eq!(
                detect_media_type(&b64(&bytes(prefix, 24)), top),
                Some(*want),
                "{top} {prefix:?}"
            );
        }
        // Base64url (the AI SDK maps `-` / `_`) and missing padding decode the same.
        let jpeg = bytes(&[0xff, 0xd8, 0xfb, 0xff], 7);
        assert_eq!(
            detect_media_type(&URL_SAFE_NO_PAD.encode(&jpeg), "image"),
            Some("image/jpeg")
        );
        // A signature longer than the bytes there are does not match.
        assert_eq!(detect_media_type(&b64(b"RIFF\x10\x00"), "image"), None);
    }

    /// An ID3v2 tag: `ID3`, version, flags, then its body's size as four 7-bit bytes.
    fn id3(body: usize) -> Vec<u8> {
        let mut out = b"ID3\x04\x00\x00".to_vec();
        out.extend([
            ((body >> 21) & 0x7f) as u8,
            ((body >> 14) & 0x7f) as u8,
            ((body >> 7) & 0x7f) as u8,
            (body & 0x7f) as u8,
        ]);
        out.resize(10 + body, 0);
        out
    }

    #[test]
    fn an_id3_tag_is_skipped_up_to_its_bound_and_no_further() {
        // A small tag, then an MP3 frame.
        let mut mp3 = id3(300);
        mp3.extend(bytes(&[0xff, 0xfb], 16));
        assert_eq!(detect_media_type(&b64(&mp3), "audio"), Some("audio/mpeg"));
        // The largest tag looked past: its frame is still found.
        let mut big = id3(MAX_ID3_TAG_BYTES - 10);
        big.extend(bytes(b"fLaC", 16));
        assert_eq!(detect_media_type(&b64(&big), "audio"), Some("audio/flac"));
        // One byte more: the frame is past the bytes decoded, so nothing is found.
        let mut bigger = id3(MAX_ID3_TAG_BYTES - 10 + ID3_SCAN_BYTES);
        bigger.extend(bytes(b"fLaC", 16));
        assert_eq!(detect_media_type(&b64(&bigger), "audio"), None);
        let mut past = id3(MAX_ID3_TAG_BYTES - 10 + 9);
        past.extend(bytes(b"fLaC", 16));
        assert_eq!(detect_media_type(&b64(&past), "audio"), None);
    }

    #[test]
    fn only_the_front_of_the_bytes_is_ever_decoded() {
        // A valid front and a tail that is not base64 at all: the tail is never read.
        let front = b64(&bytes(b"%PDF-1.7", 18));
        assert_eq!(front.len(), 24);
        let text = format!("{front}{}", "!".repeat(4 * 1024 * 1024));
        assert_eq!(
            detect_media_type(&text, "application"),
            Some("application/pdf")
        );
    }
}

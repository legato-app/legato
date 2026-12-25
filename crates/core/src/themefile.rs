//! Theme files: a theme and its background picture or video in one. `.theme`, the default, is its JSON with the picture
//! inside (base64); `.ltheme` is the small one (`pack_small`). Pictures are kept by content: the same picture twice is one
//! file.

use anyhow::{Result, bail, ensure};
use base64::Engine;
use flate2::{Compression, read::ZlibDecoder, write::ZlibEncoder};
use image::{DynamicImage, GenericImageView, ImageDecoder, ImageFormat, ImageReader, Limits, codecs::jpeg::JpegEncoder, codecs::webp::WebPEncoder, imageops::FilterType};
use serde_json::Value;
use std::borrow::Cow;
use std::hash::{Hash, Hasher};
use std::io::{Cursor, Read, Write};

/// A picture a theme can use: PNG, JPEG, WebP or GIF, 15 MB at most.
pub const MAX_IMAGE: usize = 15 << 20;
/// Or a video (MP4, WebM), played muted in a loop: 40 MB at most.
pub const MAX_VIDEO: usize = 40 << 20;

/// A small theme file's first bytes, its format's version last.
const SMALL: &[u8] = b"LGTHEME\x01";
/// A small file's theme once unpacked: far past any real one, and a bound on a zlib bomb.
const MAX_JSON: usize = 1 << 20;

/// Picture or video kind from its first bytes.
pub fn image_ext(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0x89, b'P', b'N', b'G', ..] => Some("png"),
        [0xFF, 0xD8, 0xFF, ..] => Some("jpg"),
        [b'G', b'I', b'F', ..] => Some("gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("webp"),
        [_, _, _, _, b'f', b't', b'y', b'p', ..] => Some("mp4"),
        [0x1A, 0x45, 0xDF, 0xA3, ..] => Some("webm"),
        _ => None,
    }
}

pub fn is_video(ext: &str) -> bool {
    matches!(ext, "mp4" | "webm")
}

/// File name for a background picture or video: `bg-<16 hex of its content>.<kind>`.
pub fn background_name(bytes: &[u8]) -> Result<String> {
    let Some(ext) = image_ext(bytes) else { bail!("Not a PNG, JPEG, WebP, GIF, MP4 or WebM file") };
    if is_video(ext) {
        ensure!(bytes.len() <= MAX_VIDEO, "Video too big (40 MB max)");
    } else {
        ensure!(bytes.len() <= MAX_IMAGE, "Picture too big (15 MB max)");
    }
    let mut h = std::collections::hash_map::DefaultHasher::new();
    bytes.hash(&mut h);
    Ok(format!("bg-{:016x}.{ext}", h.finish()))
}

/// Theme (+ its picture) → file text.
pub fn pack(theme: &Value, picture: Option<&[u8]>) -> Result<String> {
    let mut t = theme.clone();
    let obj = t.as_object_mut().ok_or_else(|| anyhow::anyhow!("Not a theme"))?;
    obj.remove("backgroundData");
    if let Some(p) = picture {
        obj.insert("backgroundData".into(), base64::engine::general_purpose::STANDARD.encode(p).into());
    }
    Ok(serde_json::to_string_pretty(&t)?)
}

/// Theme (+ its picture) → the small file: `SMALL`, the length of what follows (u32, little-endian), the theme's compact
/// JSON under zlib, then the picture's bytes (re-encoded or scaled down when that is smaller, see `slimmed`).
pub fn pack_small(theme: &Value, picture: Option<&[u8]>) -> Result<Vec<u8>> {
    let mut bare = theme.clone();
    bare.as_object_mut().ok_or_else(|| anyhow::anyhow!("Not a theme"))?.remove("backgroundData");
    let json = serde_json::to_vec(&bare)?;
    ensure!(json.len() <= MAX_JSON, "File too big for a theme");
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::best());
    encoder.write_all(&json)?;
    let packed = encoder.finish()?;
    let tiled = theme["background"]["fit"] == "tile";
    let picture = picture.map(|picture| slimmed(picture, tiled)).unwrap_or_default();
    Ok([SMALL, &u32::try_from(packed.len())?.to_le_bytes(), &packed, &picture].concat())
}

/// JPEG quality of a re-encoded picture: no loss one sees behind a window's panels.
const JPEG_QUALITY: u8 = 85;
/// The same for WebP, which packs a few times smaller at it.
const WEBP_QUALITY: f32 = 85.0;
/// A picture wider or taller than this is carried as it is, never unfolded in memory.
const MAX_SIDE: u32 = 8192;
/// A background longer than this on a side is scaled down to it: as wide as a 1440p window.
const SHOWN_SIDE: u32 = 2560;

/// The picture at its smallest without losing what a window shows, kept only when smaller: a PNG re-encoded
/// (`repacked_png`), a JPEG scaled down or re-encoded (`repacked_jpeg`). A picture longer than `SHOWN_SIDE` is scaled
/// down to it, unless `tiled` (it repeats at its own size). Anything else, past `MAX_SIDE` or that doesn't decode stays
/// as it is.
fn slimmed(picture: &[u8], tiled: bool) -> Cow<'_, [u8]> {
    let smaller = match image_ext(picture) {
        Some("png") => repacked_png(picture, tiled),
        Some("jpg") => repacked_jpeg(picture, tiled),
        _ => None,
    };
    match smaller {
        Some(other) if other.len() < picture.len() => other.into(),
        _ => picture.into(),
    }
}

/// An opaque PNG by `lossy_of`, a see-through one by `see_through_of`. None for an animated or color-profiled one.
fn repacked_png(picture: &[u8], tiled: bool) -> Option<Vec<u8>> {
    // `acTL`: an animated PNG, of which only the first frame would be kept. `iCCP`: a color profile that would be lost.
    if picture.windows(4).any(|chunk| chunk == b"acTL" || chunk == b"iCCP") {
        return None;
    }
    let decoded = bounded_reader(picture, ImageFormat::Png).decode().ok()?;
    let see_through = decoded.color().has_alpha() && decoded.pixels().any(|(_, _, pixel)| pixel[3] != u8::MAX);
    let decoded = if !tiled && is_long(&decoded) { scaled_to_shown(decoded) } else { decoded };
    if see_through { see_through_of(decoded) } else { lossy_of(decoded) }
}

/// The smaller of a lossless WebP and a lossy one whose alpha stays exact (libwebp's default): a soft edge or a fade
/// keeps its shape, the colors lose what an opaque picture loses.
fn see_through_of(picture: DynamicImage) -> Option<Vec<u8>> {
    // 16 bits a channel, which WebP can't hold.
    let color = picture.color();
    if color.bytes_per_pixel() != color.channel_count() {
        return None;
    }
    let lossless = lossless_webp(&picture);
    let pixels = picture.into_rgba8();
    let (width, height) = pixels.dimensions();
    let lossy = webp::Encoder::from_rgba(&pixels, width, height).encode_simple(false, WEBP_QUALITY).ok();
    let lossy = lossy.map(|webp| webp.to_vec()).filter(|webp| reads_back(webp, (width, height)));
    [lossless, lossy].into_iter().flatten().min_by_key(Vec::len)
}

fn is_long(picture: &DynamicImage) -> bool {
    picture.width().max(picture.height()) > SHOWN_SIDE
}

fn lossless_webp(picture: &DynamicImage) -> Option<Vec<u8>> {
    let mut webp = Vec::new();
    picture.write_with_encoder(WebPEncoder::new_lossless(&mut webp)).ok()?;
    Some(webp)
}

/// A JPEG by `lossy_of`, turned as its EXIF says (the new one carries none), scaled down when long. One that keeps its
/// size is encoded twice: kept only when that saves at least a quarter, a few percent aren't worth a second loss. None
/// for a color-profiled one.
fn repacked_jpeg(picture: &[u8], tiled: bool) -> Option<Vec<u8>> {
    // The segment that holds a color profile, which the new picture would lose.
    if picture.windows(12).any(|bytes| bytes == b"ICC_PROFILE\0") {
        return None;
    }
    let mut decoder = bounded_reader(picture, ImageFormat::Jpeg).into_decoder().ok()?;
    let orientation = decoder.orientation().ok()?;
    let mut decoded = DynamicImage::from_decoder(decoder).ok()?;
    decoded.apply_orientation(orientation);
    if !tiled && is_long(&decoded) {
        return lossy_of(scaled_to_shown(decoded));
    }
    lossy_of(decoded).filter(|smaller| smaller.len() <= picture.len() * 3 / 4)
}

/// Bounds on what a picture can unfold to: the sides here, the memory by the reader's defaults.
fn bounded_reader(picture: &[u8], format: ImageFormat) -> ImageReader<Cursor<&[u8]>> {
    let mut reader = ImageReader::with_format(Cursor::new(picture), format);
    let mut limits = Limits::default();
    (limits.max_image_width, limits.max_image_height) = (Some(MAX_SIDE), Some(MAX_SIDE));
    reader.limits(limits);
    reader
}

fn scaled_to_shown(picture: DynamicImage) -> DynamicImage {
    picture.resize(SHOWN_SIDE, SHOWN_SIDE, FilterType::Lanczos3)
}

/// The smaller of a JPEG and a lossy WebP. The WebP only if our own decoder reads it back at the same size.
fn lossy_of(picture: DynamicImage) -> Option<Vec<u8>> {
    let pixels = picture.into_rgb8();
    let (width, height) = pixels.dimensions();
    let mut jpeg = Vec::new();
    JpegEncoder::new_with_quality(&mut jpeg, JPEG_QUALITY).encode_image(&pixels).ok()?;
    let webp = webp::Encoder::from_rgb(&pixels, width, height).encode_simple(false, WEBP_QUALITY).ok();
    let webp = webp.map(|webp| webp.to_vec()).filter(|webp| webp.len() < jpeg.len() && reads_back(webp, (width, height)));
    Some(webp.unwrap_or(jpeg))
}

/// Whether our own decoder reads a WebP from libwebp back at its size: the only one that will open it.
fn reads_back(webp: &[u8], sides: (u32, u32)) -> bool {
    bounded_reader(webp, ImageFormat::WebP).decode().is_ok_and(|back| back.dimensions() == sides)
}

/// Either kind of theme file → theme JSON (still to be checked by the interface) and its picture, if any.
pub fn unpack_bytes(bytes: &[u8]) -> Result<(Value, Option<Vec<u8>>)> {
    let Some(rest) = bytes.strip_prefix(SMALL) else {
        return unpack(std::str::from_utf8(bytes).map_err(|_| anyhow::anyhow!("Not a theme file"))?);
    };
    let damaged = || anyhow::anyhow!("Damaged theme file");
    let (length, rest) = rest.split_first_chunk::<4>().ok_or_else(damaged)?;
    let (packed, picture) = rest.split_at_checked(u32::from_le_bytes(*length) as usize).ok_or_else(damaged)?;
    let mut json = Vec::new();
    ZlibDecoder::new(packed).take(MAX_JSON as u64 + 1).read_to_end(&mut json).map_err(|_| damaged())?;
    ensure!(json.len() <= MAX_JSON, "File too big for a theme");
    let mut theme: Value = serde_json::from_slice(&json).map_err(|_| damaged())?;
    theme.as_object_mut().ok_or_else(damaged)?.remove("backgroundData");
    if picture.is_empty() {
        return Ok((theme, None));
    }
    // The picture check bounds its size too.
    background_name(picture)?;
    Ok((theme, Some(picture.to_vec())))
}

/// File text → theme JSON (still to be checked by the interface) and its picture, if any.
pub fn unpack(text: &str) -> Result<(Value, Option<Vec<u8>>)> {
    ensure!(text.len() <= MAX_VIDEO * 4 / 3 + (1 << 20), "File too big for a theme");
    // Notepad's mark, on a theme edited by hand.
    let mut t: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|_| anyhow::anyhow!("Not a theme file"))?;
    let obj = t.as_object_mut().ok_or_else(|| anyhow::anyhow!("Not a theme file"))?;
    let picture = match obj.remove("backgroundData") {
        Some(Value::String(b)) => {
            let bytes = base64::engine::general_purpose::STANDARD.decode(b).map_err(|_| anyhow::anyhow!("Damaged picture in the theme"))?;
            background_name(&bytes)?;
            Some(bytes)
        }
        _ => None,
    };
    Ok((t, picture))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 1, 2, 3];

    #[test]
    fn names_follow_the_content() {
        let a = background_name(PNG).unwrap();
        assert!(a.starts_with("bg-") && a.ends_with(".png") && a.len() == 23, "{a}");
        assert_eq!(background_name(PNG).unwrap(), a);
        assert_ne!(background_name(&[0x89, b'P', b'N', b'G', 9]).unwrap(), a);
        assert!(background_name(b"MZ\x90\x00").is_err());
        assert!(background_name(b"\0\0\0\x20ftypisom").unwrap().ends_with(".mp4"));
        assert!(background_name(&[0x1A, 0x45, 0xDF, 0xA3, 1]).unwrap().ends_with(".webm"));
        // Pictures stay at 15 MB; videos may be bigger.
        let mut big = vec![0x89, b'P', b'N', b'G'];
        big.resize(MAX_IMAGE + 1, 0);
        assert!(background_name(&big).is_err());
        big[..8].copy_from_slice(b"\0\0\0\x20ftyp");
        assert!(background_name(&big).is_ok());
    }

    #[test]
    fn a_theme_file_carries_its_layout_as_written() {
        // A newer version's keys included: this app keeps them, the interface reads what it knows.
        let theme = json!({ "name": "Moved", "layout": { "v": 1, "regions": { "right": ["sidebar"] }, "pages": { "header": { "art": "end" } }, "later": [1] } });
        assert_eq!(unpack(&pack(&theme, None).unwrap()).unwrap().0, theme);
        assert_eq!(unpack(&pack(&theme, Some(PNG)).unwrap()).unwrap().0, theme);
    }

    #[test]
    fn a_theme_file_carries_its_script_as_written() {
        let theme = json!({ "name": "Coded", "script": { "api": 1, "code": "theme.style('')\n", "permissions": ["theme:events"], "later": { "kept": true } } });
        assert_eq!(unpack(&pack(&theme, None).unwrap()).unwrap().0, theme);
        assert_eq!(unpack(&pack(&theme, Some(PNG)).unwrap()).unwrap().0, theme);
    }

    #[test]
    fn a_theme_file_carries_its_picture() {
        let theme = json!({ "name": "Night", "bg": "#000000", "background": { "image": "bg-0000000000000000.png" } });
        let text = pack(&theme, Some(PNG)).unwrap();
        let (back, pic) = unpack(&text).unwrap();
        assert_eq!(back, theme);
        assert_eq!(pic.as_deref(), Some(PNG));
        assert!(unpack("{\"backgroundData\": \"TVqQ\"}").is_err());
        assert!(unpack("[1]").is_err());
        assert_eq!(unpack(&pack(&theme, None).unwrap()).unwrap().1, None);
        assert_eq!(unpack_bytes(format!("\u{feff}{text}").as_bytes()).unwrap().0, theme);
    }

    #[test]
    fn a_small_file_carries_the_same_theme_and_picture() {
        let theme = json!({ "name": "Night", "bg": "#000000", "css": ".kicker { letter-spacing: 0.2em; }\n", "background": { "image": "bg-0000000000000000.png" } });
        for picture in [Some(PNG), None] {
            let (back, found) = unpack_bytes(&pack_small(&theme, picture).unwrap()).unwrap();
            assert_eq!((back, found.as_deref()), (theme.clone(), picture));
        }
    }

    #[test]
    fn an_opaque_png_travels_as_the_smaller_of_jpeg_and_webp() {
        // Noise in a gradient: what a PNG packs badly.
        let mut noise = 7u32;
        let pixels = image::RgbaImage::from_fn(128, 128, |x, y| {
            noise = noise.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            image::Rgba([x as u8, y as u8, (noise >> 16) as u8, 255])
        });
        let png = |pixels: &image::RgbaImage| {
            let mut bytes = Vec::new();
            pixels.write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png).unwrap();
            bytes
        };
        let carried = |picture: &[u8]| unpack_bytes(&pack_small(&json!({ "name": "Night" }), Some(picture)).unwrap()).unwrap().1.unwrap();
        let opaque = png(&pixels);
        let kept = carried(&opaque);
        let mut jpeg = Vec::new();
        JpegEncoder::new_with_quality(&mut jpeg, JPEG_QUALITY).encode_image(&DynamicImage::from(pixels.clone()).into_rgb8()).unwrap();
        assert!(kept.len() < opaque.len() && kept.len() <= jpeg.len(), "{} against {} and {}", kept.len(), opaque.len(), jpeg.len());
        // The same with a color profile, a real chunk after the header: not a byte changed.
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::best());
        encoder.write_all(b"a profile").unwrap();
        let chunk = [&b"iCCPicc\0\0"[..], &encoder.finish().unwrap()].concat();
        let mut crc = flate2::Crc::new();
        crc.update(&chunk);
        // 8 bytes of signature, 25 of header chunk.
        let profiled = [&opaque[..33], &(chunk.len() as u32 - 4).to_be_bytes(), &chunk, &crc.sum().to_be_bytes(), &opaque[33..]].concat();
        assert!(image::load_from_memory(&profiled).is_ok());
        assert_eq!(carried(&profiled), profiled);
        // The plain file never re-encodes.
        assert_eq!(unpack(&pack(&json!({}), Some(&opaque)).unwrap()).unwrap().1, Some(opaque));
    }

    #[test]
    fn a_photo_like_png_travels_as_a_webp_of_the_same_size() {
        // Soft shapes with a little grain, as a photo has.
        let mut noise = 7u32;
        let photo = image::RgbImage::from_fn(320, 200, |x, y| {
            noise = noise.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            let grain = (noise >> 16) as u8 % 12;
            let wave = |value: u32| ((value as f32 / 23.0).sin() * 90.0 + 120.0) as u8 + grain;
            image::Rgb([wave(x), wave(y), wave(x + y)])
        });
        let mut png = Vec::new();
        photo.write_to(&mut Cursor::new(&mut png), ImageFormat::Png).unwrap();
        let kept = unpack_bytes(&pack_small(&json!({ "name": "Night" }), Some(&png)).unwrap()).unwrap().1.unwrap();
        let back = image::load_from_memory(&kept).unwrap();
        assert_eq!((image_ext(&kept), back.width(), back.height()), (Some("webp"), 320, 200));
        assert!(kept.len() < png.len(), "{} against {}", kept.len(), png.len());
    }

    #[test]
    fn a_see_through_png_travels_as_the_smaller_webp_its_alpha_exact() {
        let png = |picture: DynamicImage| {
            let mut bytes = Vec::new();
            picture.write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png).unwrap();
            bytes
        };
        let carried = |picture: &[u8]| unpack_bytes(&pack_small(&json!({ "name": "Night" }), Some(picture)).unwrap()).unwrap().1.unwrap();
        // Flat colors fading across.
        let flat = png(image::RgbaImage::from_fn(256, 256, |x, y| image::Rgba([(y / 32 * 30) as u8, 90, 200, x as u8])).into());
        let kept = carried(&flat);
        assert_eq!(image_ext(&kept), Some("webp"));
        assert!(kept.len() < flat.len(), "{} against {}", kept.len(), flat.len());
        assert_eq!(image::load_from_memory(&kept).unwrap().into_rgba8(), image::load_from_memory(&flat).unwrap().into_rgba8());
        // Noise in every channel, which only a lossy WebP packs: smaller, its alpha not changed.
        let mut noise = 7u32;
        let mut next = move || {
            noise = noise.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            (noise >> 16) as u8
        };
        let noisy = png(image::RgbaImage::from_fn(64, 64, |_, _| image::Rgba([next(), next(), next(), next()])).into());
        let kept = carried(&noisy);
        assert_eq!(image_ext(&kept), Some("webp"));
        assert!(kept.len() < noisy.len(), "{} against {}", kept.len(), noisy.len());
        let alpha = |picture: &[u8]| image::load_from_memory(picture).unwrap().into_rgba8().pixels().map(|pixel| pixel[3]).collect::<Vec<_>>();
        assert_eq!(alpha(&kept), alpha(&noisy));
        // 16 bits a channel, which WebP can't hold.
        let deep = png(image::ImageBuffer::<image::Rgba<u16>, _>::from_fn(64, 64, |x, _| image::Rgba([0, 0, 0, x as u16])).into());
        assert_eq!(carried(&deep), deep);
        // A color profile or an animation would be lost: the same flat picture, one chunk more after its header.
        for chunk in [&b"iCCPicc  x"[..], b"acTL       "] {
            let mut crc = flate2::Crc::new();
            crc.update(chunk);
            // 8 bytes of signature, 25 of header chunk.
            let marked = [&flat[..33], &(chunk.len() as u32 - 4).to_be_bytes(), chunk, &crc.sum().to_be_bytes(), &flat[33..]].concat();
            assert_eq!(carried(&marked), marked);
        }
    }

    /// A picture of `width` x 64 that packs badly.
    fn wide_pixels(width: u32) -> image::RgbaImage {
        let mut noise = 7u32;
        image::RgbaImage::from_fn(width, 64, |x, y| {
            noise = noise.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            image::Rgba([x as u8, y as u8, (noise >> 16) as u8, 255])
        })
    }

    /// The same as a PNG, one pixel's alpha as given.
    fn wide_png(width: u32, alpha: u8) -> Vec<u8> {
        let mut pixels = wide_pixels(width);
        pixels.put_pixel(3, 3, image::Rgba([0, 0, 0, alpha]));
        let mut bytes = Vec::new();
        pixels.write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png).unwrap();
        bytes
    }

    #[test]
    fn a_picture_wider_than_a_window_is_scaled_down() {
        let carried = |theme: Value, picture: &[u8]| unpack_bytes(&pack_small(&theme, Some(picture)).unwrap()).unwrap().1.unwrap();
        let opaque = wide_png(3000, 255);
        let scaled = carried(json!({ "background": { "fit": "cover" } }), &opaque);
        let decoded = image::load_from_memory(&scaled).unwrap();
        assert_eq!((image_ext(&scaled), decoded.width(), decoded.height()), (Some("webp"), SHOWN_SIDE, 55));
        // A tile repeats at its own size.
        let tiled = carried(json!({ "background": { "fit": "tile" } }), &opaque);
        assert_eq!(image::load_from_memory(&tiled).unwrap().width(), 3000);
        // A see-through one too.
        let see_through = carried(json!({}), &wide_png(3000, 254));
        let decoded = image::load_from_memory(&see_through).unwrap();
        assert_eq!((image_ext(&see_through), decoded.width(), decoded.height()), (Some("webp"), SHOWN_SIDE, 55));
    }

    /// The same as a JPEG, with one marker segment put right after its start when given.
    fn wide_jpeg(width: u32, segment: Option<(u8, &[u8])>) -> Vec<u8> {
        let mut bytes = Vec::new();
        JpegEncoder::new_with_quality(&mut bytes, 100).encode_image(&image::DynamicImage::from(wide_pixels(width)).into_rgb8()).unwrap();
        if let Some((marker, payload)) = segment {
            let length = (payload.len() as u16 + 2).to_be_bytes();
            bytes.splice(2..2, [&[0xFF, marker][..], &length, payload].concat());
        }
        bytes
    }

    #[test]
    fn a_long_jpeg_is_scaled_down_and_turned_as_its_exif_says() {
        let carried = |theme: Value, picture: &[u8]| unpack_bytes(&pack_small(&theme, Some(picture)).unwrap()).unwrap().1.unwrap();
        let sides = |picture: &[u8]| {
            let decoded = image::load_from_memory(picture).unwrap();
            (decoded.width(), decoded.height())
        };
        let long = wide_jpeg(3000, None);
        let scaled = carried(json!({}), &long);
        assert_eq!((image_ext(&scaled), sides(&scaled)), (Some("webp"), (SHOWN_SIDE, 55)));
        assert!(scaled.len() < long.len(), "{} against {}", scaled.len(), long.len());
        // EXIF orientation 6 (a quarter turn): "Exif", a TIFF header, one tag.
        let exif = b"Exif\0\0MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0";
        assert_eq!(sides(&carried(json!({}), &wide_jpeg(3000, Some((0xE1, exif))))), (55, SHOWN_SIDE));
        // Not a byte changed: a color-profiled one.
        let profiled = wide_jpeg(3000, Some((0xE2, b"ICC_PROFILE\0\x01\x01a profile")));
        assert!(image::load_from_memory(&profiled).is_ok());
        assert_eq!(carried(json!({}), &profiled), profiled);
        // A tiled one or a short one keeps its size, re-encoded when that saves a quarter.
        let tiled = carried(json!({ "background": { "fit": "tile" } }), &long);
        assert_eq!(sides(&tiled), (3000, 64));
        assert!(tiled.len() <= long.len() * 3 / 4, "{} against {}", tiled.len(), long.len());
        let short = wide_jpeg(SHOWN_SIDE, None);
        let kept = carried(json!({}), &short);
        assert_eq!((image_ext(&kept), sides(&kept)), (Some("webp"), (SHOWN_SIDE, 64)));
        // One already packed tight saves less: not encoded twice.
        let mut tight = Vec::new();
        JpegEncoder::new_with_quality(&mut tight, 40).encode_image(&DynamicImage::from(wide_pixels(SHOWN_SIDE)).into_rgb8()).unwrap();
        assert_eq!(carried(json!({}), &tight), tight);
    }

    #[test]
    fn a_small_file_packed_before_still_unpacks() {
        // As written when pictures were never scaled: `{"name":"Old"}` and a PNG's first bytes.
        let old = [SMALL, b"\x16\x00\x00\x00\x78\xda\xab\x56\xca\x4b\xcc\x4d\x55\xb2\x52\xf2\xcf\x49\x51\xaa\x05\x00\x22\x3e\x04\x7b\x89\x50\x4e\x47\x01\x02\x03"].concat();
        let (theme, picture) = unpack_bytes(&old).unwrap();
        assert_eq!((theme, picture.as_deref()), (json!({ "name": "Old" }), Some(PNG)));
    }

    #[test]
    fn an_older_json_file_still_opens() {
        let old = "{\n  \"name\": \"Old\",\n  \"backgroundData\": \"iVBORwECAw==\"\n}";
        let (theme, picture) = unpack_bytes(old.as_bytes()).unwrap();
        assert_eq!((theme, picture.as_deref()), (json!({ "name": "Old" }), Some(PNG)));
    }

    #[test]
    fn a_damaged_small_file_is_refused() {
        let good = pack_small(&json!({ "name": "Night" }), None).unwrap();
        // Cut inside the zlib block, with its length made to match.
        let mut cut = good[..good.len() - 6].to_vec();
        let length = (cut.len() - 12) as u32;
        cut[8..12].copy_from_slice(&length.to_le_bytes());
        let mut long = good.clone();
        long[8..12].copy_from_slice(&u32::MAX.to_le_bytes());
        // Two megabytes of one letter pack into a few kilobytes.
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::best());
        encoder.write_all(format!("{{\"name\":\"{}\"}}", "a".repeat(2 << 20)).as_bytes()).unwrap();
        let packed = encoder.finish().unwrap();
        let bomb = [SMALL, &(packed.len() as u32).to_le_bytes(), &packed].concat();
        for bad in [SMALL.to_vec(), good[..10].to_vec(), long, cut, bomb] {
            assert!(unpack_bytes(&bad).is_err(), "{} bytes", bad.len());
        }
        // Bytes after the theme that are no picture.
        assert!(unpack_bytes(&[&good[..], b"MZ"].concat()).is_err());
    }

    #[test]
    fn a_small_file_is_smaller() {
        let colors: serde_json::Map<String, Value> = ["bg", "panel", "raised", "recess", "line", "lineSoft", "ink", "ink2", "ink3", "ink4", "accent", "onAccent", "ledOff"].iter().map(|key| (key.to_string(), "#112233".into())).collect();
        let mut theme = Value::Object(colors);
        theme["name"] = "Sample".into();
        theme["css"] = (0..40).map(|n| format!(".part-{n} {{\n  letter-spacing: 0.2em;\n  border-radius: {n}px;\n}}\n")).collect::<String>().into();
        // A picture's bytes don't compress: noise stands for them.
        let mut noise = 7u32;
        let mut picture = PNG[..4].to_vec();
        picture.extend((0..300_000).map(|_| {
            noise = noise.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            (noise >> 16) as u8
        }));
        for picture in [None, Some(picture.as_slice())] {
            let (json, small) = (pack(&theme, picture).unwrap().len(), pack_small(&theme, picture).unwrap().len());
            eprintln!("theme file: JSON {json} bytes, small {small} bytes");
            assert!(small * 5 < json * 4, "{small} against {json}");
        }
    }
}

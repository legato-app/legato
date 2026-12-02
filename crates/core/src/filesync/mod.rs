//! Sync Mode's local files, the parts that need no network (the design: plan-v2, "Sync Mode carries every local file").
//! Pure and off by default: nothing calls it yet. A file's identity here is the SHA-256 of its whole content, written
//! `s2:<hex>` so a later `b3:` (BLAKE3) can live beside it.
//!
//! - `names`: the name another device gives a file, made safe before anything is written under it.
//! - `census`: the strict census of a watched folder, which says when it did not see all of it.

pub mod census;
pub mod names;

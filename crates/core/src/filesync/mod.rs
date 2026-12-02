//! Sync Mode's local files, the parts that need no network (the design: plan-v2, "Sync Mode carries every local file").
//! Pure and off by default: nothing calls it yet. A file's identity here is the SHA-256 of its whole content, written
//! `s2:<hex>` so a later `b3:` (BLAKE3) can live beside it.
//!
//! - `link`: `same_link`, the rule that files only go between two devices on one local link.
//! - `names`: the name another device gives a file, made safe before anything is written under it.
//! - `census`: the strict census of a watched folder, which says when it did not see all of it.
//! - `place`: where a received file waits and where it lands.
//! - `state`: `filesync.db`, what the sync remembers, in a file of its own (the library's schema is not touched).

pub mod census;
pub mod link;
pub mod names;
pub mod place;
pub mod state;

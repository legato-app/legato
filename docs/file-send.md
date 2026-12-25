# Send local files to another device (design, 2026-12-16)

The owner's ask (2026-11-30): the library syncs, the MP3s don't, so a phone shows a PC's songs but plays them through
YouTube. This is the **picked** half: the user chooses what goes (a song, a selection, an album, a playlist), to which
of their devices, and the other device says yes first. The automatic half (everything, deletions; below) comes later on
the same wire.

## Reused, nothing new on the network

- **Pairing and trust**: only a device already paired in Settings › Your devices (`devices.rs`, the pair key in the
  keychain). No second pairing, no code to type.
- **Discovery**: `_legato._tcp`, TCP 47822 (`connectors::devices`). The hello `Hello::Files` already exists; an older
  Legato drops it, and it only goes to a device whose intro said `files >= 1`.
- **The wire**: `connectors::files` (SPAKE2 from the pair key, AES-256-GCM or ChaCha20-Poly1305, one hop to live,
  `same_link` on both ends), `filemsg` and `filesxfer` (offer, the receiver's want list, up to 4 flows, resume from the
  kept offset, a hash per file, cancel). Tested in CI over in-memory pipes.
- **The receiving disk**: `filesdisk::DiskSink` (a `.legato-part`, the final name made with `create_new`, never an
  overwrite) and `DiskAsk` (what this folder already has is not asked for, a file deleted since is; no room =
  declined before the user is asked).
- **Linking**: the receiving folder is one of the library's folders, so its own scan links each file to the song already
  there (title, artist, length), as for any file the user adds. Nothing is received through a folder that is a link.

## New

1. `filesdisk::DiskSource::picked`: a source over files the library knows (absolute paths), hashed once when the user
   sends, each offered under its file name only (no folders of the sender's disk travel). A `.lrc` beside a song goes
   with it.
2. `connectors::filesnet`: the data flows over TCP (`Dialed`: the sender opens them with the session's token;
   `Accepted`: the receiver's listener hands over the flows whose token is its session's) and the interface adapter
   (`interfaces()`: `if-addrs` plus the platform's kind of link: Windows `IfType` 6 or 71 with a connector present,
   Linux `/sys/class/net/<name>/type` 1 and `wireless`, names elsewhere).
3. The shell (`src-tauri/src/filesend.rs`): `files_send(peer, songs)`, `files_answer(yes)`, `files_cancel()`; the
   listener answers `Hello::Files`; events for the question and the progress.
4. The interface (`ui/src/features/filesend/`): "Send to a device" in a song's, a selection's, an album's and a
   playlist's menu (local files only, absent while no device is paired), the question on the receiving device, a toast
   with the progress and Cancel. The website's privacy row "Send files to your devices".

## Decided alone (2026-12-16; the owner asleep, asked to choose)

- **Picked, not everything**: the 2026-12-01 word "everything is sent, no pick" is the automatic sync's. This one is
  the 2026-11-30 line's "a pick of what to send"; the automatic one reuses all of it later.
- **Flat names**: a file arrives as its file name in the receiving folder; a clash takes the next free name
  (`Song (2).mp3`). The sender's folder names never travel (they can carry a person's name).
- **Receiving folder**: `Music/Legato` on a PC (the system's Music folder) unless the user picks another in Settings ›
  Accounts › Local files (`receivedFolder`, this PC only), added to the library's folders once a file arrived. A phone
  receives into `Download/Legato` (Download takes any kind of file, the `.legato-part` too, and the phone's scan already
  reads it), with plain file writes: Android 11 on lets an app write its own files there. The phone says `files: 1` only
  when a probe file can be written and removed there, so below Android 11 nothing is sent to it. No MediaStore.
- **A yes for every offer**, on the receiving device, with the number of songs, the size and the room left
  ("12 songs, 340 MB. 49.7 GB will be left."). No setting to turn receiving on: the question is the guard, and only a
  paired device can ask. Unanswered in 15 minutes = declined (`filesxfer::Settings::decision_wait`).
- **Only the user's own files**: songs whose file the library's scan found. Never a platform's audio, never a
  personal server's song (its file is not on this device).
- **Same link only**: Wi-Fi, a cable or a hotspot, as the sync's rule says; a VPN or mobile data is refused with a
  plain message, never routed around.
- **One transfer at a time** per device; a second offer while one runs is declined as busy.

## Not done yet

The automatic sync (below), Android's receiving side tried on a real phone, the speed measures, Android's interface
kind by its network's transport (names for now), a transfer that survives the app being closed.

## The automatic half (designed 2026-12-01, not built as a feature)

Sync Mode carries every local file between the user's own devices: everything, no pick of songs (the owner, 2026-12-01),
as fast as possible. The idea came from LocalSend, the code is ours: never its source, its crate or its protocol text
(its code is Apache-2.0, and its protocol text names no licence). What is left to do is in [plan-v2](notes/plan-v2.md) ›
Sync, devices and sharing.

**The owner's answers (2026-12-01), which bind whoever builds it:**

- Files only go straight between two devices on one local link (Wi-Fi, a cable, a phone's hotspot), checked on both ends
  (`same_link`). Mobile data, VPN and relays are refused, always. One sentence under the switch says so; there is no
  Wi-Fi setting and no size cap.
- Off until the user turns it on, per device. Songs and playlists sync as before, and an older Legato ignores it.
- Before the first copy, the receiving device says the size and asks: "50 GB free on this phone. Syncing your local
  files will take 10 GB, 40 GB will be left. Sync them?", with the number of songs. Counted: only the files it lacks, on
  the drive that receives them, read again just before starting. Not enough room: said plainly, in GB, and nothing
  starts. Both devices show the same figures. The time left shows once the copy runs, from its real speed.
- Asked again when a later sync is over 1 GB or would leave under 10 % of the drive free, not at each new song. Room
  running out midway pauses it, and what was received stays.
- A file deleted on one device is deleted on the others. What never counts as a deletion: a drive unplugged, a
  permission withdrawn, a folder taken out of Legato's list or moved, a scan that read nothing, a sync turned off, an
  app reinstalled or a new device. What counts: a file this device's folder held, gone while the folder itself still
  reads. Only the copy synced (same hash) goes; a file changed since stays; a file moved or renamed (same hash
  elsewhere) is no deletion. Deletions are kept with their time, like `sync_gone`. A test for each case: this is the
  part that can lose the user's music.
- Past 20 files or 10 % of them, counted over a rolling 24 h, a yes is asked on the device that would delete.
- A setting in Sync Mode's section, per device (`LOCAL_SETTINGS` in `syncmode.rs`): "When a file is deleted on another
  device": move it to the bin here (the default), delete it for good here, or keep it here. Where a device has no bin
  (Android's to check), that choice is absent, "for good" is never picked silently in its place, and the first deletion
  asks. "Keep": the file stays, isn't sent back to the device that deleted it and isn't asked about again. Switched from
  "keep" to deleting: only deletions made after that.
- The `.lrc` files beside the songs travel from the start. A small hidden marker file sits in each watched folder on PCs
  once deletions are on; no deletion is sent from a folder without it.

**Speed, measured and not guessed.** Two devices, one 5 GB file and 500 songs, Wi-Fi and cable, beside LocalSend and
`iperf3` on the same link. Done: at least as fast as LocalSend and within 10 % of `iperf3`'s TCP figure (to confirm once
measured). Our own sealed frames stay unless TLS 1.3 measures more than 10 % faster. Leads: streams in parallel, a
connection kept open, AES-GCM where the processor has it and ChaCha20 elsewhere, BLAKE3 while writing, large buffers, no
compression.

**Slices, in order:** 0 measures and Android probes; 1 names, census, state; 2 the wire; 3 PC to phone, one folder, the
size question, no deletion (the first useful one); 4 room on PCs; 5 both ways, all folders; 6 speed; 7 edits, conflicts,
bin; 9 deletions, dry run; 10 deletions applied (8, Wi-Fi only, is gone).

**Built, with tests on temporary folders, loopback and in-memory pipes only:**

- 1, `crates/core/src/filesync/`: `names` (each refusal and replacement, device names, NFC, case clashes), `census` (any
  error makes a folder incomplete; OneDrive's online-only files listed, never opened; `.lrc` only beside its song, 1 MiB
  at most) and `state` (`filesync.db` v1; a lost, corrupt or newer file is set aside and started again with no base).
- 2, `filesync::link::same_link` and `connectors::{files, filemsg, filesxfer}`: the wire above, which file sending uses,
  with `filesnet` for the real network.
- 3a, `filesync::place` and `connectors::{filesdisk, freespace}`: received files, resumed parts, free space. File
  sending uses it too.
- Not built: the folder's marker and token (`.legato.id`), `.lrc` pairing in a sync, the table of deletions, Android's
  MediaStore, and the automatic session itself.

**For whoever builds the next slices:**

- A hash is SHA-256, written with its prefix `s2:`, so a later `b3:` (BLAKE3) stays possible (chosen alone, 2026-12-02).
- Names already on the disk are compared without case, and NTFS's table is not `to_lowercase`: always `create_new`, then
  another name on `AlreadyExists`. Names between devices are compared in NFC on both sides; the census keeps a Mac's NFD
  name as it is.
- After a reception, the time is read back from the disk, never the sender's (FAT rounds it). The sender hashes while it
  sends: a difference means count the file again and announce it again, never "corrupt".
- On Android, read back the name MediaStore really wrote (`DISPLAY_NAME`, `RELATIVE_PATH`) and keep the match.
- A file kept online only has no hash: the interface says it can't be offered. Google Drive and Dropbox files without
  those attributes are downloaded by hashing them: say it, or detect it.
- A resume whose rehash outlasts the 2 minute stall fails: songs are far below that.
- Deletions: a Unix mount point that is unmounted turns into an empty folder on the root volume, which looks complete.
  Files that were once on another volume and a folder that is empty now are a doubt, not a deletion.

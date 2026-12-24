# Send local files to another device (design, 2026-12-16)

plan-v2 "Send local music files from one device to another" (the owner, 2026-11-30): the library syncs, the MP3s
don't, so a phone shows a PC's songs but plays them through YouTube. This is the **picked** half: the user chooses what
goes (a song, a selection, an album, a playlist), to which of their devices, and the other device says yes first. The
automatic half (plan-v2 "Sync Mode carries every local file", everything, deletions) comes later on the same wire.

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
  there (title, artist, length), as for any file the user adds.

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
4. The interface (`ui/src/features/filesend/`): "Send to a device" in a song's, a selection's, an album's and a playlist's menu
   (local files only, absent while no device is paired), the question on the receiving device, a toast with the progress
   and Cancel. The website's privacy row "Send files to your devices".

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

The automatic sync (plan-v2), Android's receiving side tried on a real phone, the speed measures (plan-v2 "Speed, measured"), Android's
interface kind by its network's transport (names for now), a transfer that survives the app being closed.

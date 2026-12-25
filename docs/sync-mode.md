# Sync Mode (phase 4.2, 2026-10-21)

Several PCs share one library without a server of ours. Rule change by the user (2026-10-16 brief): syncing through
OneDrive and the local network is allowed; everything else stays (no backend, secrets in the keychain, the interface
never reaches the network itself).

## What travels

Everything the user made, from one PC to the others:

- playlists made in the app and imported ones (name, songs, order, the songs added here to an imported one, kept
  through its imports on every PC), songs added by hand, songs removed from the library;
- which of those lists holds the likes made in Legato and not sent yet (`own_likes`, its id; never its name), in a
  protected folder or between paired devices only. A PC that has such a list keeps its own; a list that isn't said to be
  the likes is an ordinary one, shown under its name and never sent as likes;
- listening history, mix preferences (Less / Never) and star ratings (the latest one wins, a rating taken off too);
- Live Editor versions and presets (songs found by their ids on the other side);
- settings, key by key, except this PC's own: interface size, mini player spot and width, update channel, cover cache size, phone remote, streaming overlay and its visualizer, defaults version, sidebar width, mini player place, close to tray, automatic updates, keyboard shortcuts, the welcome, reopen, microphone choices, Discord, the alarm (both PCs would ring), picture-in-picture's place and opening it on minimize, keep the screen on, the Discord sign-in (its keychain is this PC's), scanning QR codes with the webcam (this PC's camera), asking this PC's media players first (its media session), the folders marked as audiobooks, the playlists and albums kept offline and whether they copy over mobile data, animations and background motion (what this PC draws; Legato Lite starts with them off);
- the YouTube Music accounts picked for sync, by address and channel: each PC numbers those of its own session. A list
  that arrives waits (`ytm_accounts_received`) until this PC's session, asked once then each time Settings shows the
  accounts, has them all; one missing, this PC's choice stays. The sync directions follow the account, not its number;
- how playlist covers are arranged (the `cover_layouts` row: one time for the whole row, the latest wins);
- the list of connected services ("Signed in there, not here", with a button to Accounts);
- the song played last and where it stopped (2026-11-02, `now`: the saved session's current song and position, with its
  time). Another PC where nothing plays offers it when it is newer than its own: a toast once, then "Resume … from …" in
  the idle player bar; the song is this library's row when found, else played from its YouTube id. A playing song's
  position alone never rewrites the file (`hash` leaves it out unless paused): a new song or a pause does.

Never: local file paths (each PC scans its own folders; their songs are matched by title, artist and length), the
rest of the playback session (queue, shuffle, volume), lyrics cache, updater state, WebView2 cookies (YouTube sign-in) or service tokens,
nor which themes' code this PC allowed (`theme-code.json`, in the app's data folder): a synced theme with code is
reviewed again on each PC, a message with Review saying so.

## Secrets

The brief's two options are both used, by the user's choice:

- **Protected folder** (password, recommended when asked): files sealed with ChaCha20-Poly1305 under an Argon2id key
  (64 MiB, 3 passes; passwords of 10 characters or more) from the password and the folder's salt. The Music Detector token travels
  sealed and fills what's missing on the other PC (never replace). The key stays in each PC's keychain; the password is
  never stored. A check value in `sync.json` tells a wrong password at once.
- **Plain folder**: no secrets in the files. Other PCs show the account list and the user signs in again.
- **Local network**: always sealed end to end (SPAKE2 key from the 6-digit code), so secrets travel too.

A protected folder refuses plain files (no downgrade by someone who can write to the folder).

## OneDrive

Found from the variables OneDrive sets (`OneDriveConsumer`, `OneDrive`, `OneDriveCommercial`). Asked once (a
notice at start: "OneDrive is on this PC: sync…?", then Settings › Sync Mode): set up with or without a password.

Layout: `<folder>\Legato Sync\sync.json` (protected or not, salt, check) and one `<pc id>.legatosync` per PC
(gzip'd JSON, sealed or not). Each PC writes only its own file (temp file, then rename), so OneDrive never has to
merge one and never makes "conflict copies". Every minute (and at start, and on "Sync now"): other PCs' files that
changed are merged; this PC's file is written again only if its content changed (hash without its time; `Library::snapshot_mark`, a count of the rows written, says that nothing did
without building it: the same for the network's stamp below), so two PCs
never ping-pong. A file that can't be read (half arrived, damaged, a newer app's, sealed or not when the folder is the
other way) keeps no other from syncing nor this PC's from being written (`sm::OtherFiles`): it is left as it is and tried
again at each round, and after 2 min 30 unchanged (until then the cloud may still be writing it) a message names its PC
once (`sync-unreadable`; the config row remembers PCs' names and that it was said), Settings › Sync Mode as long as it
lasts. A key that isn't the folder's, or a folder that lost its password, stops the round before anything is read or
written (`Manifest::round_key`), until the user enters the password or joins again from Settings (the library never goes there
in clear by itself). A `sync.json` that can't be read is never taken for a new folder (`Manifest::read`). "Another folder…" takes any folder the PCs share (another cloud folder, a NAS, a USB stick).

## Your devices on the same network (v2, 2026-11-02)

The owner's ask (2026-11-02): a phone with a PC as well as two PCs, either way round, with a code or a QR code; the
devices listed with their kind and whether they are here; trusted devices that never ask for the code again; a sync
each time two of them share a network. It replaced the first way (2026-10-21), a one-off swap under a code: a code only
pairs with the device that shows it, and no setting here gives way before that.

- **Sync over the network** (per device, off until used): the device announces itself on the local network (mDNS
  `_legato._tcp`: its random sync id, name, system and form, a stamp; nothing else), listens on TCP 47822 (another
  port when taken) and lists the other Legato devices it hears. Off: nothing announced, nothing listening.
- **Pairing**: one device shows a 6-digit code and its QR code (`legato://pair?c=<code>&h=<ip:port>,…&i=<id>`); the
  other types the code (offers found by mDNS, flag `c=1`) or scans the QR (a phone: no mDNS needed, the addresses are
  in it). SPAKE2 from the code as before: an address has 5 wrong codes, the offer closes after 20 in all or 10 minutes.
  The typing side asks each device showing a code, 5 wrong answers at most, one per computer before a second. Each side says whether it
  trusts the other ("Trust this device", on by default); when both do, both keep a pair key (SHA-256 of a label and the
  session key: 256 bits) in the keychain (`sync_peer_<id>`). Then the snapshots are swapped, secrets included (the
  channel is sealed).
- **Trusted devices**: later syncs need no code: SPAKE2 keyed by the pair key, its identity bound to both ids (nothing
  to guess, a fresh session key each time). "Forget" deletes the key here; the other side's next try fails and shows
  "Pair again"; it asks again every 10 minutes (`Peer::tries`), and a sync that works clears it. A connection cut midway
  is not a refusal.
- **Sync automatically** (per device, on by default): every minute, and seconds after a change here (a counter of
  library, history and shared settings writes (`sync_times`; not the session nor the sync config), looked at every 2 s; the round waits 2 s of quiet
  and runs 5 s after the last at the earliest, that gap doubling up to a minute while changes keep coming, back to 5 s
  after a quiet minute: `dv::change_gap`), after a trusted device shows up or its stamp or automatic flag changes
  (`dv::round_now`, `Heard::wakes`). Its stamp (TXT `s`: 12 hex of SHA-256 of its snapshot without its time) is compared: a sync runs when the other's stamp
  changed since the last merge, or this one's since the last send. When both sync automatically, the smaller id starts, and the other
  after 10 s due with nothing from it (`dv::GRACE`). The app back on screen, or leaving it, syncs at once (`devices_wake`); on
  Android the playback service lingers off screen (30 s, or 10 minutes after the last music) so that round ends before the app is frozen.
  Off: "Sync now" only. Every 10 minutes a sync runs anyway when a stamp can't be heard.
- **Live** (2026-11-19, the owner's ask: "tu fais un truc et sync instantanée"): a change here (the library tells of
  each write, `Versions::on_change`: no polling) is pushed, once the library has been still 300 ms, to every trusted
  device heard that takes it (TXT `l=1`, said with `a=1`: automatic devices only). The push is only what changed since
  what that device has of this one (`sm::changes_since`: playlists, preferences, ratings, deletions, Live Editor
  versions, settings stamped after the last snapshot or push it took, plays of the last hour; no secrets, no playing
  song), merged by the same rules. One short connection per push (hello `{"v":2,"op":"live",…}`, the trusted
  handshake, one sealed message of 1 MB at most, an ack): nothing held open, nothing between changes. The round still
  runs seconds later as the catch-up (songs added by hand outside a playlist, changes merged from a third device, a
  push lost). A push refused, unreachable, too big or to an older app (it can't read the hello and drops it): said
  nowhere, the round brings it. Not before the first swap since the app started (nothing to measure "since" against).
  10 pushes a minute at most (`dv::live_now`: each builds a snapshot here; an import is the round's). A push merged
  here goes on to the others and once back to its sender, who merges nothing (never skipped: a change made here
  meanwhile goes with it).
- **Here or not**: on this network = resolved by mDNS and not withdrawn, or reached in the last 3 minutes; else "Not on
  this network" with the last sync. All of it runs in Rust (`devices.rs` `spawn`), right after the first screen: a window
  minimised, in the tray or suspended changes nothing, a phone goes on until Android freezes the app.
- **Looking again** (`look_again`, Dec 2026): on a new address of this device (mdns-sd compares them every 5 s:
  `Event::Moved`), on waking (a 2 s wait of the loop that took 15 s: `dv::slept`, a phone's app unfrozen too), and as the
  app comes back on screen. The device announces itself again and mDNS asks after the others from its shortest delay.
  Both are needed: mDNS asks at 1, 2, 4 s... up to an hour apart, and once a silent device's records ran out (2 minutes)
  its questions still name that device as known, so it doesn't answer them (half an hour to an hour), while the device
  itself, back from sleep, announced nothing. Either one cures it (tried with a suspended process, Dec 2026).
- **Asked directly** (`dv::Asked`, `wire::answers`): the last addresses are kept per device (4 at most, private ones), and
  each trusted device is asked there whether it is here: a sync's hello, its one-byte answer, closed. Any version answers
  it. Asked once as mDNS hears it, and at each new look; one mDNS doesn't hear (Wi-Fi that drops multicast, a "public"
  network) after 5, 10, 20 s... up to 10 minutes while it is silent, every 2 minutes while it answers; every 10 s while
  the list is on screen. A trusted device that is asked and hears nothing of the other asks back, so one side hearing is
  enough. mDNS losing one that answered last time: asked before it is said gone. No proof of identity: only the dot
  and the start of a sync, which has its own handshake, depend on it.
- **Leaving**: the app closing says goodbye on mDNS (`devices::leave`). A device gone without a word (asleep, its Wi-Fi
  off) is noticed as its records run out, 2 minutes at most, or in about 15 s while the list is on screen.
- **At rest**: a trusted device that is heard costs nothing more than mDNS itself; the loop wakes every 2 s, and not at
  all while the network is off or no device is paired.
- **Wire**: frames of a 4-byte length and bytes. A hello in clear (1 KB at most): `{"v":2,"op":"pair"}` or
  `{"v":2,"op":"sync","from":<id>,"to":<id>}` (or `"op":"live"`, above). After the handshake every message is sealed (ChaCha20-Poly1305, a
  counter nonce per direction). The server's intro first (id, name, system, form, port, trust; 4 KB at most), then the
  client's; snapshots (64 MB at most) flow only once both intros opened, so nobody without the code gets a big buffer.
  Then an ack.
- **Only this network**: connections from private, link-local or loopback addresses (`remote::private`), 4 at a time,
  a timeout on every step.
- **Kinds**: system `windows | macos | linux | android | ios`, form `tower | laptop | desktop | phone | tablet`.
  Windows: a laptop when it has a system battery (`GetSystemPowerStatus`), else a tower. The list draws the form with
  the system's logo as a badge, and a dot with words for "on this network".
- **Never**: a pair key, a code or a snapshot in the log; nothing through the internet; a device heard but never paired
  gets nothing.

Code: `crates/core` `devices.rs` (kinds, the QR link, who starts), `crates/connectors` `devices.rs` (wire, pairing,
trusted sync, presence), `src-tauri` `devices.rs` (listener, presence, the auto timer, keychain, commands),
`ui/src/features/syncmode/Devices.tsx`.

## Conflicts

Newest change wins, per item: a whole playlist (its `updated`), a setting key, a removed song, a preference, a Live
Editor version. Deletions are remembered (`sync_gone`: playlist, removed-then-added-back, edit, history cleared) so a
PC that missed them deletes too instead of bringing things back. Listening history is a union (one listen = song +
start time) of the 50,000 newest by date (`history::drop_oldest_plays`, after a listen here as after a merge; those of the
last second kept all stay, so every PC keeps the same ones). A listen older than that is never taken in again. Ties keep
what's here. Clocks come from each PC (Windows keeps them in time).

Spotify disconnected with "remove" (2026-11-27): each song that left is recorded (`import-left`, `spotify:<id>`). Every
merge then takes it from the other PCs by the disconnect's own rule: it stays where that PC has a play, a rating, a
list or anything else of the user's, or another source. Another PC's library doesn't bring it back. Imported or added
again (`import-back`, newer): it comes back everywhere. An older Legato keeps the records and sends them on, and keeps
the songs until it updates.

First sync: the PC set up first (or the one showing the code) is the reference for settings never changed since. A PC
that joins, by the folder or with a code, takes the others' settings: its own lose their times (`take_others_settings`),
unless it already syncs or resumes its own (the same folder, even stopped meanwhile: its file is there; paired devices;
a code after it forgot one). Changing to a folder that holds other PCs is joining them. After that, any change on any PC wins by its time; a
setting a PC saves for the first time (an update's new one) carries none.

Playlists made in the app got random ids at schema v10 (were `custom-<row id>`, which two PCs could both make).
Settings naming playlists by row id (`hiddenPlaylists`, `playlistCovers`, and the `cover_layouts` row) are translated to
portable keys and back.

## Code

- `crates/core` `syncmode.rs`: snapshot, merge, sealing, manifest, OneDrive folders; `library.rs` v10 (change times,
  `sync_gone`, random custom ids, edit uids); `history.rs` (preference and rating times, history clears remembered).
- `crates/connectors` `devices.rs`: the devices sync's wire and mDNS presence. `crates/core` `devices.rs`: kinds, the QR link, who starts, the rows.
- `src-tauri` `syncmode.rs`: config (`sync` row: PC id, folder, asked), keychain key, minute timer, commands, events
  `sync` (merged: the UI reloads) and `sync-pickup` (another PC's last song; `sync_pickup` for one that came
  before the interface listened). Snapshots read WebView2 cookies: async commands only. Its config row also holds the
  devices sync's switches and trusted devices.
- `src-tauri` `devices.rs`: the listener (TCP 47822), presence, the code shown, pairing, the automatic round, pair keys
  in the keychain; events `devices` (the list changed) and `device-offer` (a pairing on the side showing the code).
- `ui/src/features/syncmode/`: `syncmode.ts` (reload on merge, the OneDrive question), `pickup.ts` + pure
  `pickupOffer.ts` (pick up on another PC), `SyncSection.tsx`
  (Settings › Sync Mode), `Devices.tsx` (Your devices, Add a device) with `DeviceIcon.tsx` and pure `devicesView.ts`.

## Tested

Unit: merge both ways, newest wins and deletions spread, removed songs / preferences / ratings / cleared history, Live Editor
versions across different row ids, settings per key with this PC's own kept, playlist keys translated, sealing and
wrong password and downgrade, OneDrive variables, pairing and wrong code. Live (2026-10-21, the user's library
of 2,944 songs): protected folder set up in 1.1 s, snapshot 287 KB sealed, a round 0.2 s; another PC's identical file
merged in 0.4 s with nothing written; a playlist made "on another PC" arrived; network sync with itself over mDNS in
3.9 s. Not tested: two real PCs through a real OneDrive account.

## Profiles

A computer with several profiles (plan-v2 "Profiles") syncs each apart. The first profile uses the folder as before,
so an older Legato sees its files alone; another profile uses `Legato Sync/<its uid>/`, with a password of its own, and
neither sends nor takes the settings the profiles share (`profile_share`). A snapshot of another profile is never
merged. Over the network only the first profile syncs for now.

A snapshot names its profile unless it is the first's, so older files are the first's. Each computer draws its own
profiles' uids: only first profiles match between computers, and a phone (one profile) syncs with the first only.
Settings merged into the first profile are written to `shared.json`, so the others take them as they open; a first
profile that joins a sync clears that file's setting times, so what arrives wins over what was there.

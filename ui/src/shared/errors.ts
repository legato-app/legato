import { msg, tr } from './i18n/i18n'
import { offered } from './liteCuts'
import { phoneApp } from './platform'

/** What went wrong, in words a listener can act on; detail = the raw message (Rust's error chain) for a closer look. */
export interface Explained {
  text: string
  detail?: string
}

// Linux, its sound server away (player output.rs): the system's own words after it, which can be the network's.
const SOUND_AWAY = /system's sound isn't answering/
const NO_OUTPUT = /(no|any) output device/i
const OUTPUT_HELD = /error opening the stream|could not start playing the stream|failed to get the config for the given device|could not list supported configs|sound output doesn't answer/i
/** About the sound output, so over once one plays. */
export const outputFailed = (error: string) => SOUND_AWAY.test(error) || NO_OUTPUT.test(error) || OUTPUT_HELD.test(error)

// Network failures as Rust (reqwest, Windows sockets) and the webview word them. "Too Many Requests" is HTTP's own
// casing: the explanation below says it in lowercase, so explaining twice changes nothing.
const KINDS: [RegExp, string][] = [
  [SOUND_AWAY, msg('The system’s sound isn’t answering: the music goes on by itself once it’s back')],
  // Changes sent to a YouTube Music account (connectors ytmusic/, src-tauri ytm_*.rs): before the network's words, which
  // may follow. The service's name goes in front (`SERVICE`) when Rust starts with it.
  [/^YouTube Music gave no clear answer/, msg('No clear answer: the playlist may have been made. Look there, or sync, before trying again.')],
  [/^YouTube Music refused to (make|change)/, msg('This change was refused')],
  [/^YouTube Music doesn't show this playlist/, msg('This playlist was deleted, or belongs to an account you don’t sync')],
  [/^YouTube Music didn't say who sees/, msg('The service is having trouble right now: try again later.')],
  [/^The YouTube Music account changed/, msg('The YouTube Music account changed in the meantime: open this again')],
  [/^That Google account isn't synced/, msg('That Google account isn’t synced any more')],
  [/^Changes made here aren't sent/, msg('Changes made here aren’t sent to this YouTube Music account (Settings › Accounts)')],
  [/^Done on YouTube Music, not here/, msg('Done on YouTube Music, but not here: the next sync brings it')],
  [/^A YouTube Music playlist holds/, msg('A YouTube Music playlist holds 5000 songs at most')],
  // core share.rs `check_length`.
  [/^This playlist is too long to share/, msg('This playlist is too long to share: 10,000 songs at most')],
  // A playlist's rows picked, then moved by another edit or a sync (crates/core playlists.rs ROWS_MOVED).
  [/^This playlist has just changed/, msg('This playlist has just changed: nothing was removed, try again')],
  // Pairing two devices, syncing with one and sending files to it (connectors devices.rs, files.rs, core syncmode.rs,
  // src-tauri devices.rs, filesend.rs).
  [/^Wrong code$/, msg('Wrong code')],
  [/^The code has 6 digits/, msg('The code has 6 digits')],
  [/^This isn't a Legato pairing code/, msg('Not a Legato pairing code')],
  [/^No device is showing a code on this network/, msg('No device is showing a code on this network. Is the other one on the same Wi-Fi, with its code still open?')],
  [/^The other device said no(?!: pair)/, msg('The other device isn’t showing a code any more: open a new one there')],
  [/^Too many wrong codes: start again/, msg('Too many wrong codes: start again')],
  [/^Code expired: start again/, msg('Code expired: start again')],
  [/^The other device stopped answering|^The connection was cut/, msg('The other device stopped answering: check that Legato is still open there, then try again')],
  [/^Unreachable(:|$)|^Another device( answers there)?$/, msg('The other device can’t be reached: check that both are on the same network and that no firewall blocks Legato')],
  [/^Not on this network$/, msg('Not on this network')],
  [/^Not on the same (network: both|local link)/, msg('Not on the same network: both devices need one Wi-Fi or a cable (no VPN, no mobile data)')],
  [/^Can't use the local network/, msg('Legato can’t use the local network: check your connection, then try again')],
  [/^Only the first profile pairs/, msg('Only the first profile pairs with other devices for now')],
  [/^This device syncs another profile/, msg('The two devices use different profiles: nothing was synced')],
  [/^That device no longer knows this one/, msg('It forgot this device: pair again')],
  [/^Pair this device (first|again)|^This device isn't paired/, msg('This device is no longer paired with that one: pair them again')],
  [/^Sync file from a newer version/, msg('The other device runs a newer Legato: update this one')],
  // The shared folder (core syncmode.rs `Manifest`).
  [/^Enter the sync password on this PC/, msg('This device doesn’t have this sync folder’s password: enter it to sync again')],
  [/^This sync folder had a password/, msg('This sync folder had a password and has none any more: nothing is read or written here until you join it again. Join only if one of your devices was set up that way.')],
  [/^The sync folder's sync\.json can't be read/, msg('The sync folder’s file sync.json can’t be read. Give the folder time to finish syncing. If it stays this way, delete that file, then stop syncing and set it up again on each device.')],
  [/^(Handshake failed|Frame too big|Bad (intro|frame|reply|first message)|No ack|Damaged sync data)/, msg('The two devices didn’t understand each other: update Legato on both, then pair them again')],
  [/^That device said no: it forgot this one/, msg('The other device said no: pair the two again, or check that it can receive files')],
  [/^That device can't receive files/, msg('That device can’t receive files: update Legato on it (a phone needs Android 11 or newer)')],
  [/^Files are already being sent/, msg('Files are already being sent')],
  [/^None of these songs has a file/, msg('None of these songs has a file on this device')],
  [/^These files can't be read|^The file could not be read/, msg('These files can’t be read on this device')],
  // Listening rooms (connectors rooms.rs, roomlink.rs, roomsignal.rs, src-tauri rooms.rs).
  [/^This room is full$/, msg('This room is full')],
  [/^No room on this network$/, msg('No room on this network')],
  [/^Not a Legato room code$/, msg('Not a Legato room code')],
  [/^Already in a room$/, msg('Already in a room')],
  [/^This room runs another version of Legato$/, msg('This room runs another version of Legato')],
  // Joins shut a while after too many wrong codes (Rust's `rooms::shut_ms`).
  [/^Too many wrong codes$/, msg('Too many requests for now: wait a few minutes, then try again.')],
  [/^Couldn’t reach the room$/, msg('Couldn’t reach the room: two strict networks can’t meet. Try the same Wi-Fi, or another connection.')],
  // Rust's own chain may follow "No answer".
  [/^No answer( from the room)?(:|$)|^Not a room$/, msg('No answer from the room. Is it still open?')],
  [/^No relay reachable$|^No network$|^The relay closed|^No (offer|STUN address)$|^No answer from the STUN|^Not an (offer|answer)$/, msg('No relay answered. Check your connection, then try again.')],
  // The relay's own reason follows its first words.
  [/^The relay refused/, msg('The relay refused this room. Try again later.')],
  [/^Rooms over the internet need Legato on a computer$/, msg('Rooms over the internet need Legato on a computer.')],
  // Cast to speakers and lyrics translation (connectors dlna.rs, translate.rs, src-tauri cast.rs).
  [/^Only songs from your files or your music server can be cast/, msg('Only songs from your files or your music server can be cast.')],
  [/^This kind of file cannot be cast/, msg('This kind of file cannot be cast to a speaker')],
  [/^This PC has no address on a local network/, phoneApp ? msg('This phone has no address on a local network') : msg('This PC has no address on a local network')],
  [/^Not an address on this network|^A song is only handed out/, msg('The speaker’s address is not on your local network, so nothing was sent')],
  [/^This device cannot play from the network/, msg('This device cannot play from the network')],
  [/ refused (SetAVTransportURI|Play|Pause|Stop|Seek|SetVolume) \(/, msg('The speaker refused the command')],
  [/^Not a language code|^Too many lines to translate/, msg('This song cannot be translated into this language')],
  [/^The translation service has had enough/, msg('The translation service has had enough for today: try again later')],
  [/^The translation service refused/, msg('The translation service refused this text')],
  [/^The translation came back in a different shape/, msg('The translation came back misshapen: try again')],
  [/^None of this playlist['’]s songs are on that server/, msg('None of this playlist’s songs are on that server')],
  [/^\d+ of this playlist['’]s songs aren['’]t on that server/, msg('Some of this playlist’s songs aren’t on that server: take them out first')],
  // Your music server (connectors subsonic.rs, player http.rs, src-tauri servers.rs): before the generic network ones,
  // their own words say which server and what to do.
  [/^Your music server refused the sign-in/, msg('Your music server refused the sign-in: check the user and the password')],
  [/^Your music server(['’]s address isn['’]t right| doesn['’]t answer)/, msg('Your music server doesn’t answer: check that it’s on and that its address is right')],
  [/^Your music server['’]s certificate isn['’]t trusted/, msg('Your music server’s certificate isn’t trusted (a self-signed one?): use its http:// address on your network, or give it a certificate from a known authority')],
  [/^Your music server is too old for Legato: it needs Jellyfin/, msg('Your music server is too old for Legato: it needs Jellyfin 10.9 or newer')],
  [/^Your music server is too old for Legato/, msg('Your music server is too old for Legato: it needs the Subsonic API 1.13 or newer')],
  [/^That address isn['’]t a Subsonic server/, msg('That address isn’t a Subsonic server: check it (Navidrome’s is like http://192.168.1.10:4533)')],
  [/^Your music server (cut the connection|stopped sending|sent no audio)/, msg('Your music server stopped sending this song: check your network, then play it again')],
  [/^Your music server no longer has this song|^Your music server doesn['’]t have this item/, msg('Your music server no longer has this song: sync it again in Settings › Accounts')],
  [/^Your music server isn['’]t signed in/, msg('Your music server isn’t signed in: sign in again in Settings › Accounts')],
  [/^Your music server no longer accepts this sign-in/, msg('Your music server no longer accepts this sign-in: sign in again in Settings › Accounts')],
  [/^That address isn['’]t a Jellyfin server/, msg('That address isn’t a Jellyfin server: check it (Jellyfin’s is like http://192.168.1.10:8096)')],
  [/^That address isn['’]t a Plex server/, msg('That address isn’t a Plex server')],
  [/^Your music server sent a format Legato can['’]t play/, msg('Your music server sent a format Legato can’t play')],
  [/^Your music server speaks a newer API/, msg('Your music server speaks a newer API than Legato knows')],
  [/^Your music server doesn['’]t let this user do that/, msg('Your music server doesn’t let this user do that')],
  // Keep offline (src-tauri servers.rs and offline.rs).
  [/^Your music server doesn['’]t allow keeping songs/, msg('Your music server doesn’t allow keeping songs on this device')],
  [/^Not enough free space to keep more songs/, msg('Not enough free space to keep more songs on this device')],
  [/^The copy couldn['’]t be written/, msg('The copy couldn’t be written')],
  [/^Your music server only takes the password sent as it is/, msg('Your music server only takes the password sent as it is: use its https:// address, then confirm')],
  [/^Your music server doesn['’]t take this kind of sign-in/, msg('Your music server doesn’t take this kind of sign-in for this user')],
  // Sign in with Plex (connectors plex.rs, src-tauri plex.rs).
  [/^Plex['’]s sign-in doesn['’]t answer/, msg('Plex’s sign-in doesn’t answer: check your internet connection, then try again')],
  [/^Plex refused the sign-in/, msg('Plex refused the sign-in: sign in with Plex again')],
  [/^Plex is busy right now/, msg('Plex is busy right now: try again in a minute')],
  [/^Plex['’]s sign-in failed/, msg('Plex’s sign-in failed: try again later')],
  [/^Plex['’]s sign-in code expired/, msg('Plex’s sign-in code expired: sign in with Plex again')],
  [/^Your Plex account has no server/, msg('Your Plex account has no server: set one up in Plex, then sign in again')],
  // Its music drive away, most likely (src-tauri servers.rs `emptied`).
  [/^Your music server says it has no songs/, msg('Your music server says it has no songs any more: the ones here are kept. If that’s right, sign out of it in Settings › Accounts')],
  [/^Your music server says one of its libraries has no songs/, msg('One of your Plex libraries says it has no songs any more: the ones here are kept. If that’s right, delete that library in Plex')],
  [/^Your music server (failed|said:)|^The server didn't say which playlist/, msg('The service is having trouble right now: try again later.')],
  [/^Type your server['’]s address/, msg('Type your server’s address, like http://192.168.1.10:4533')],
  [/^Your server['’]s address starts with/, msg('Your server’s address starts with http:// or https://')],
  [/^Type your server['’]s user and password/, msg('Type your server’s user and password')],
  [/^Music server: sync direction is Off/, msg('Sync direction is Off: nothing comes in (Settings › Accounts)')],
  [/dns error|no such host|^The network is not available|error trying to connect|tcp connect error|network is unreachable|os error (10050|10051|10065|11001|11004)|failed to fetch/i, msg('No internet connection: check your network, then try again.')],
  [/timed out|deadline has elapsed|os error 10060/i, msg('The service took too long to answer: try again in a moment.')],
  [/\b429\b|Too Many Requests|refused a moment ago|→ 403 Forbidden[^]*Sorry/, msg('Too many requests for now: wait a few minutes, then try again.')],
  [/→ 5\d\d\b|\b50[0234] (Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)/i, msg('The service is having trouble right now: try again later.')],
  // Pasted Deezer / Apple Music / YouTube playlist links (crates/connectors deezer.rs, itunes.rs): said by Rust in English, shown in the user's language.
  [/^This playlist is private or doesn't exist/, msg("This playlist is private or doesn't exist")],
  // Spotify's public embed (spotify_embed.rs) can't see a private list: what works instead.
  [/^This Spotify playlist is private or doesn't exist/, msg("This Spotify playlist is private or doesn't exist: private playlists and Liked Songs come in with Add music › Spotify")],
  [/^This Spotify album is private or doesn't exist/, msg("This Spotify album was removed, or isn't available in your country")],
  [/^This album was removed, or isn't available in its store/, msg("This album was removed, or isn't available in its store")],
  [/^That link is a single song: paste a playlist or album link/, msg('That link is a single song: paste a playlist or album link')],
  [/^This link is a YouTube mix/, msg('This link is a YouTube mix, made up anew each time: only a playlist can be imported')],
  [/^This playlist has no songs/, msg('This playlist has no songs')],
  [/^This Deezer link doesn't lead to a playlist or an album/, msg("This Deezer link doesn't lead to a playlist or an album")],
  [/^Deezer is busy right now/, msg('Deezer is busy right now: try again in a minute')],
  // Add music › Spotify data export (crates/core spotify_export.rs).
  [/^No Spotify lists in that file/, msg("No Spotify lists in that file: it should come from Exportify or Spotify's data export")],
  // Spotify's copied song links (src-tauri spotify_paste.rs).
  [/^No Spotify song links in that text/, msg('No Spotify song links in that text')],
  [/^Spotify's pages didn't answer/, msg("Spotify's pages didn't answer: try again later")],
  // A pasted Spotify song link (crates/connectors spotify_embed.rs `track`): removed, or its page names nothing here.
  [/^This Spotify track doesn't exist|^Spotify page without track data|^Not a Spotify track|^Spotify track without/, msg("This Spotify song was removed, or isn't available in your country")],
  // Pasted SoundCloud song links (crates/connectors soundcloud.rs, src-tauri links.rs song_link).
  [/^SoundCloud shares a playlist's songs only with registered apps/, msg("SoundCloud shares a playlist's songs only with registered apps: paste one song's link at a time")],
  [/^This SoundCloud link doesn't lead to a song/, msg("This SoundCloud link doesn't lead to a song")],
  [/^This SoundCloud link doesn't exist/, msg("This SoundCloud link doesn't exist")],
  [/^This SoundCloud song is private or doesn't exist/, msg("This SoundCloud song is private or doesn't exist")],
  [/^This song wasn't found on YouTube/, msg("This song wasn't found on YouTube: nothing to play it from")],
  // Pasted song links from Deezer, Apple Music and other services (deezer.rs, itunes.rs link_song, song_page.rs).
  [/^This (Deezer|Apple Music) song was removed, or isn't available in its store/, msg("This song was removed, or isn't available in its store")],
  [/^This (Deezer |Apple Music )?link doesn't lead to a song|^This link redirected too many times/, msg("This link doesn't lead to a song")],
  [/^This page doesn't say which song it is/, msg("This page doesn't say which song it is: search its name instead")],
  [/^This is someone's own sound/, msg("This is someone's own sound, not a released song: nothing to find on YouTube")],
  [/^This site wants a sign-in to show this song/, msg('This site wants a sign-in to show this song: search its name instead')],
  [/^This song's page doesn't exist any more/, msg("This song's page doesn't exist any more")],
  // Settings › Accounts › ListenBrainz (src-tauri listenbrainz.rs).
  [/^A ListenBrainz token is the long code/, msg('A ListenBrainz token is the long code under Settings › User token on listenbrainz.org')],
  [/^ListenBrainz does not know this token/, msg('ListenBrainz does not know this token: copy it again from listenbrainz.org › Settings')],
  [/^ListenBrainz refused your token/, msg('ListenBrainz refused your token: paste it again in Settings › Accounts')],
  // Settings › General › Restore a backup (crates/core library.rs).
  [/^Not a Legato library backup/, msg('Not a Legato library backup')],
  [/^This library was made by a newer version of Legato/, msg('This backup was made by a newer version of Legato: update the app first')],
  // Add music › a list of songs in a file (src-tauri songlist.rs).
  [/^This file['’]s letters can['’]t be read for sure/, msg('This file’s letters can’t be read for sure: save it as UTF-8, then import it again')],
  // Add music › From iTunes or MusicBee (src-tauri libfile.rs).
  [/^Not a library file: pick iTunes Music Library\.xml/, msg('Not a library file: pick iTunes Music Library.xml (from iTunes, or the copy MusicBee writes for other apps)')],
  [/^No playlists in that library file/, msg('No playlists in that library file')],
  // Connect Spotify with the account set to Off (src-tauri lib.rs). The page is named only where its Spotify row is.
  [/^Spotify: sync direction is Off/, !phoneApp && offered('playerPageImports') ? msg('Sync direction is Off: nothing comes in (Settings › Accounts)') : msg('Sync direction is Off: nothing comes in')],
  [/^Apple changed its page/, msg('Apple changed its page: paste the songs as text instead (in Add music)')],
  // What else the shell and its crates say in English of their own. After the network's words above: when a cause follows, it says more.
  [/^Sign in to YouTube Music first/, msg('Sign in to YouTube Music first (Settings › Accounts)')],
  [/signed you out|^Not signed in to|^Not connected \(|^Session expired \(|→ 401\b/, msg('Signed out: sign in again in Settings › Accounts')],
  [/^Imported Spotify playlists are read-only/, msg('Imported Spotify playlists are read-only here: change them in Spotify')],
  [/^Only playlists you own on YouTube Music/, msg('Only playlists you own on YouTube Music can be changed')],
  [/^(Playlist|Song) not found|^No such (playlist|profile|songs)|^Not (a playlist made here|an imported playlist|a YouTube Music playlist|a music server's playlist|a server song|a song|an artist|a station)$/, msg('Not in your library any more: removed or changed in the meantime')],
  [/^Not an? (Deezer|Apple Music|Spotify) playlist or album link|link not recognized|^That is not a link|^Link too long|^The link goes somewhere else/, msg('This link can’t be read: copy it again from the site or the app')],
  [/^Code expired: share again|^Too many wrong codes: share again|^Wrong code, or the sender stopped/, msg('Wrong code, or no longer shared: ask for a new code')],
  [/^No PC with Legato is sharing/, msg('Nobody is sharing on this network: check that the other device still shows its code, on the same Wi-Fi')],
  [/share code|^Share link is damaged/i, msg('This share code can’t be read: ask for it again and copy it whole')],
  [/^No QR code found/, msg('No QR code in this picture: take one that shows the whole code')],
  [/^A password is needed|^This sync (folder has a|file is protected by a) password/, msg('Enter the password')],
  [/^Wrong password(?!, or a damaged link)/, msg('Wrong password: try again')],
  [/^The sync folder (is gone|can't be read)|^This folder can't be found/, msg('This folder can’t be found: check that it is still there and that the app that syncs it is running')],
  [/^Open at startup /, msg('Open at startup isn’t available in this version of Legato')],
  [/^Updates (only run|install) /, msg('Updates only work in the installed app')],
  [NO_OUTPUT, msg('No sound output: turn on a speaker or headphones, then play again')],
  // rodio's words, the system's own after them ("Permission denied" there is no file's).
  [OUTPUT_HELD, msg('This sound output can’t be opened: another app may be keeping it for itself. Close that app, or pick another output')],
  [/^That output device isn't there/, msg('That output device isn’t there any more: pick another one')],
  [/^an (import|export) is already running/, msg('Already under way: let it finish first')],
  [/^Last\.fm was already asked today/, msg('Already asked today: new suggestions tomorrow')],
  [/^Last\.fm found no new artist/, msg('No new artist close to yours this time')],
  [/^Connect Last\.fm in Settings/, msg('Connect Last.fm first, with your own API key (Settings › Accounts)')],
  [/^Play some songs first/, msg('Play some songs first: the suggestions start from the artists you play most')],
  [/^The API key and the shared secret/, msg('The API key and the shared secret are 32 characters each (letters a–f and digits), from last.fm/api')],
  [/^That doesn't look like an AudD token/, msg('This isn’t an AudD token: it is letters and digits, from dashboard.audd.io')],
  [/^Discord isn't open/, msg('The app isn’t open: start it, then try again')],
  [/^That address isn't a podcast feed|^That podcast feed|^Not a podcast feed|^No podcast feed found|^Type a podcast feed/, msg('No podcast feed at this address: check it, or try again later')],
  [/^This episode's (address|server)/, msg('This episode can’t be reached right now: try again later')],
  [/^No preview for this track|^This song was not found on Apple Music/, msg('This song isn’t on Apple Music in your country')],
  [/^This device has no volume control/, msg('This speaker’s volume can’t be set from here')],
  [/^This radio station/, msg('This station can’t be played right now: try again later, or pick another one')],
  [/^You keep \d+ (podcasts|stations) already/, msg('This list is full: remove one first')],
  [/^No songs in that text|^Pick an M3U|^Nothing to import/, msg('No songs in it: write one per line, like “Artist - Title”, or pick an M3U, XSPF or CSV file')],
  // Edit song info and lyrics written into the file (core filetags/, local.rs `rewrite`).
  [/^This file's tags are damaged/, msg('This file’s tags are damaged or of an unusual kind: it was left as it is, so that nothing in it is lost')],
  [/^The edited file didn't read back|^Another program changed this file/, msg('The change couldn’t be saved safely, so the file was left as it is: try again')],
  [/^This file's old tags only take/, msg('This file only takes a PNG or JPEG cover')],
  [/^Only your own music files can be edited|^This kind of file can't hold lyrics|^Tags can't be edited in this kind|^not a local file/, msg('Only your own music files can be changed, in a format that holds these details')],
  [/^Only a song of your library's own files/, msg('Only a song from your own files can be shared with its sound')],
  [/^too long for a WAV|^the copy must be a new/, msg('The copy can’t be written there: pick a new WAV file, 4 GB at most')],
  [/^(Cover|Image) not available|^Cover not readable|^Can't read this cover/, msg('The cover can’t be loaded right now: try again later')],
  [/\b(Video|Picture|Image|Preview|File|file|page|Preset|song) (is )?too (big|large)\b|^(Text|These lyrics are) too long|^This is too big for a FLAC/, msg('Too big for Legato: pick something smaller')],
  [/^Not (a|an) (PNG|image|APK|theme|ZIP|Legato sync)|^(Can't open|PNG or JPEG) (this )?image|^Damaged |^That is not a picture|^That file is empty|^Unknown sync file|^Bad sync file/, msg('This file can’t be read here: it is damaged, or of another kind')],
  [/^Wikipedia has no |^Not a Wikipedia article/, msg('Wikipedia has nothing on this')],
  [/^(LRCLIB|MusicBrainz|Wikipedia|SponsorBlock|The radio directory) is busy/, msg('Too many requests for now: wait a few minutes, then try again.')],
  [/^(Deezer|Discord|Last\.fm|ListenBrainz|MusicBrainz|Wikipedia|AcoustID|SoundCloud|The radio directory|Discord's file server)\b.* (refused|answered|sent|closed|doesn't answer|could not be reached)|^The download was cut|^YouTube Music('s| gave no way| didn't show all)|^Spotify page without|^No tracks in this Spotify|→ 4\d\d\b/, msg('The service is having trouble right now: try again later.')],
  // live.js, on a YouTube video's sound.
  [/^No sound could be taken from this video/, msg('no sound could be taken from it')],
  [/^Sound processing stopped/, msg('sound processing stopped')],
  // The libraries' and the system's own words (io, reqwest, sqlite, symphonia, keyring). Windows says its errors in its own language: read by
  // their number. 32 is a file in use there, a broken pipe elsewhere; 5 is a refusal there, a failing disk elsewhere;
  // 112 is a full disk there, a host that is down elsewhere.
  [/broken pipe|host is (down|unreachable)|connection (was )?(reset|refused|closed|aborted)|os error (103|104|111|113|10053|10054|10061)\b|unexpected (end of file|eof)|error sending request|error decoding response body|request or response body error|error following redirect/i, msg('Connection cut: check your network, then try again')],
  [/peer certificate|certificate (verify|has|is not|chain)|os error -2146\d+/i, msg('No secure connection: check this device’s date and time, then any VPN or antivirus')],
  [/os error (28|112)\b|no space left|disk is full/i, msg('The disk is full: free some space, then try again')],
  [/os error (32|33)\b/, msg('Another app is using this file: close it there, then try again')],
  [/os error (2|3|15|21)\b|input\/output error|no such file or directory/i, msg('This file or folder isn’t there any more: moved, renamed, or its drive is unplugged')],
  [/os error (5|13|19|30|1314)\b|permission denied|readonly database|access is denied|^This file is read-only|^The file could not be saved there/i, msg('Legato isn’t allowed to read or write there: pick another place, or change who may use it')],
  [/the file is damaged|^this file can't be read|malformed stream|unsupported feature|format of the data has not been recognized|decoder needs to be reset|no suitable (format|codec)/i, msg('This file can’t be played: it is damaged, or in a format Legato doesn’t know')],
  [/database( table)? is locked/i, msg('The library is busy: try again in a moment')],
  [/database disk image is malformed|file is not a database/i, msg('The library’s file is damaged: restore a backup in Settings › General')],
  [/platform (failure|storage|secure storage)|matching (credential|entry) found|org\.freedesktop\.secrets|no default store has been set|^Keystore /i, msg('The system’s keychain can’t be reached: unlock it, or sign in to your session again, then try again')],
]

// What nobody can act on: the rest of the libraries' words (serde, sqlite, tauri, the browser's engine) and the shell's own checks. Said as one
// sentence; the diagnostics log keeps the words.
const TECHNICAL =
  /^((Type|Reference|Range|Syntax|DOM|Eval|URI)Error|DOMException|\w+Error:)|cannot read propert|is not (a function|defined|iterable)|undefined is not|os error -?\d+|at line \d+ column \d+|^(missing|unknown|duplicate) (field|variant) |^invalid (type|value|length|args|utf-8|number)\b|failed to fill whole buffer|valid utf-8|(UNIQUE|FOREIGN KEY|NOT NULL|CHECK) constraint|no such (table|column)|^Query returned|unable to open database|disk I\/O error|^Command \S+ (not found|not allowed)|state not managed|not allowed by ACL|relative URL without a base|builder error|panicked|HRESULT|^Invalid (settings|session|artist|lists?|accounts|mood|album|channel|country|page|playlist details|video( id)?|search|play|title)$|^Too many (tracks|files)( \(|$)|^bad (song key|edit|request)|^Bad (key|token|release search)|^(Encrypt|Key derivation) failed|^No (2D )?canvas$|^No (picture|app data folder|home folder|main window|update downloaded)|^(download failed|(profiles|shared)\.json |PickedFile\.|Android's |A (title and an artist|tempo|code|rating|profile's) |Numbers go up|Lyrics are needed|The (first|open) profile is never|Token exchange|Port \d+ is busy)/i
export const UNEXPLAINED = msg('Something went wrong: try again. If it comes back, copy the diagnostics (Settings › About) into a bug report')

/** A service named first, as Rust prefixes its errors ("YouTube Music: …"): it stays in front of the explanation. */
const SERVICE = /^(YouTube Music|YouTube|Apple Music|Spotify|Last\.fm|LRCLIB|AudD|Discord)\b/

/** The text of an error, without the "Error: " JavaScript puts in front of a thrown string. */
export const rawOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error: /, '').trim()

// A local file named first ("C:\\Music\\song.flac: …", player lib.rs): its name stays, its folders go.
const FILE = /^(?:[A-Za-z]:)?[\\/](?:[^:\n]*[\\/])?([^\\/:\n]+\.\w{2,5}): /

/** Its song named first (the player's store): the title is no part of the error. */
const SONG = /^“(.+?)”: (?=Your music server)/

// Your music server's own words (connectors subsonic.rs, servers.rs), its code left out: they alone say what went wrong.
const SERVER_SAID = /^Your music server said: ([^]+?)(?: \(code -?\d+\))?$/

/** A raw error, or the same text when it's already in plain words (most of the app's own errors are). */
export function explain(error: unknown): Explained {
  const raw = rawOf(error)
  const song = SONG.exec(raw)
  if (song) return { text: `${tr('“{title}”', { title: song[1] })}: ${explain(raw.slice(song[0].length)).text}`, detail: raw }
  const words = SERVER_SAID.exec(raw)?.[1]
  if (words) return { text: tr('Your music server answered: “{words}”', { words }), detail: raw }
  const known = KINDS.find(([re]) => re.test(raw))?.[1] ?? (TECHNICAL.test(raw) ? UNEXPLAINED : undefined)
  if (!known) return { text: raw }
  const named = [SERVICE, FILE].map((re) => re.exec(raw)?.[1]).find((name) => name && !known.startsWith(name))
  return { text: named ? `${named}: ${tr(known)}` : tr(known), detail: raw }
}

/** A known failure in plain English, service first ("Spotify: No internet connection…"); undefined for any other text. Never
 * translated: the diagnostics log is read by whoever fixes the bug, whatever the interface's language. */
export function plainKind(error: unknown): string | undefined {
  const raw = rawOf(error).replace(SONG, '')
  const kind = KINDS.find(([re]) => re.test(raw))
  if (!kind) return undefined
  const service = SERVICE.exec(raw)?.[1]
  return service ? `${service}: ${kind[1]}` : kind[1]
}

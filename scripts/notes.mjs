// Release notes from commit subjects. Shared by scripts/release.mjs (every beta: the commits since the previous release)
// and scripts/promote.mjs (a Stable: everything since the previous Stable), so both say it the same way. Every line goes
// in, grouped (the owner's rule, 2026-11-05: no "And 39 more"). Each line ends with its author's GitHub login, asked of
// GitHub (no name is written here), then the full changelog's link and the contributors.
import { execFileSync } from 'node:child_process'

const REPOSITORY = process.env.GITHUB_REPOSITORY || 'legato-app/legato'
/** Sections in the order shown. The app reads these headers and says them in the user's language (`features/update/notes.ts`). */
const KINDS = [
  ['feat', 'Added'],
  ['fix', 'Fixed'],
  ['perf', 'Performance improved'],
]
/** Scopes whose changes nobody meets in the app: the website (2026-11-01: a beta's card listed the scroll story's six),
 *  the repository's own tools, Linux until a release carries it, and profiles until their screen lands (slice 5). */
const HIDDEN_SCOPES = new Set(['site', 'landing', 'ci', 'test', 'e2e', 'release', 'promote', 'scripts', 'bench', 'dev', 'build', 'deps', 'types', 'linux', 'profiles', 'files', 'filesync'])
/** Words only a developer reads: a subject carrying one stays out. */
const DEVELOPER_WORDS = /__\w+__|\.(?:ts|tsx|rs|mjs|yml|toml)\b|\bpnpm\b|\bcargo\b|\bclippy\b|\bCI\b|\bcompile error\b|\bthe tests\b/
/** Subjects already in the history that tell the code's inner workings in plain words. */
const INTERNAL_SUBJECTS = new Set([
  'the Lite edition in the shell, its own identifier and update feed',
  "Legato Lite's interface leaves out what it cuts, from one table",
  'Legato Lite builds without its cut commands, plugins, internet rooms and Music Detector',
  "Lite's interface never calls the visualizer stream or draws the Discord account",
  'the event names stay in the api call, not a hand-written type',
  // Rearrange's first slice: helpers only, nothing to see in the app until its screen lands.
  "the moves of a rearranged layout, within the theme rules, written back as a theme's layout",
  // Profiles' core halves, nothing to see until their screen (slice 5).
  'the model of profiles on one computer',
  'which profile a launch opens, read from its arguments',
  'what the profiles of one computer share',
  "a sync snapshot says its profile, another's is refused",
  'a profile renamed, its code set or taken off',
  // Diagnostics and the phone's inner signals.
  'log stalls, a phone leaving the screen and three stack frames',
  'the page knows when the screen is off (legatoScreen(on), one state, several listeners); Sync Mode keeps its wake',
  // A theme's script block, kept and carried before any screen shows it.
  "keep a theme's script block as it came, never run",
  'save a restored theme script at once',
  "keep a theme's script through a sync with an older app",
  // A theme's code runs in Rust, but nothing starts one yet.
  "run a theme's code as a plugin of its own kind",
  // Cover layouts' plumbing: the layouts themselves have their own lines.
  "read and set a playlist's cover layout",
  "a playlist's cover layout, kept in its own synced row",
  // A fix to a fix no release carried yet.
  'the tagged-name pass leaves a song turned back since the last one',
  // A test fix with no change a listener meets.
  'list the profile row, not its group, as desktop only',
  // Stable 2026-12: the slices of features that have their own line (recap story, offline, cast, Spotify's key, .ltheme).
  'in Lite too',
  "the core of keeping a server's songs on the device",
  "the recap story's shell, in dev builds only",
  "the recap story's palette, grain and small renders",
  "the recap story's slides as data",
  "the recap story's flat pictures: display, rows, figures, months, emblems",
  "the recap story's objects and their eleven scenes",
  "the recap story's cards, their words and layout in two shapes",
  "the recap's share cards draw the story's objects",
  'a share code sealed with a password, version 5',
  "read a renderer's position, read and set its volume",
  'keep one cast session, with its status and volume',
  'serve a song of your music server by fetching it as the speaker asks',
  "remove the keyed connector, its commands and the phone's sign-in link",
  "retire the old app key from the keychain, and sign out of Spotify's page alone",
  'carry where a play came from, beside the plays and never over a known one',
  "keep where each play's queue was started",
  'carry an opaque PNG as a smaller JPEG in a .ltheme file',
  'send an opaque picture as lossy WebP when it is smaller than JPEG',
  'a see-through PNG travels as a lossless WebP in a small theme file',
  "a .ltheme's long JPEG is scaled down too",
  "a small theme file's picture is scaled down past 2560 px",
  'keep a color-profiled PNG as it is and bound what re-encoding unfolds',
  // Stable 2026-12: fixes to what no Stable carried yet (the recap story, the loading mark, the history check, kept
  // songs, sealed share links, merged songs, Spotify without a key).
  'one look for a recap\'s record and months, an emblem never flipped, one glow a colour',
  'rows a recap slide gives up stay readable to a screen reader',
  'a recap slide gives way before it shrinks past reading, and its objects keep their true shapes and sharp covers',
  'a recap slide taller than a small window shrinks into it instead of scrolling',
  "the recap's end slide keeps its arrows, draws what it shows and says what failed",
  'the recap waits while hidden, is read out, and turns its arrow keys right to left',
  "keep the recap story's slide counter left to right",
  "keep the recap story's arrow keys in order in Arabic and Hebrew",
  "hold the recap story's mark and name through a theme's CSS",
  'the radio arrows stay in the recap, and living-room mode keeps its own',
  'a skipped artist is no discovery, three coins, no month said in a month',
  'show the loading mark after a second when a usually quick wait drags, and let the liquid follow the outlines',
  "the loading mark's liquid waits for the outlines, and a theme's filter and mask stay held",
  'no loading mark when only the library is shown',
  "keep the mark's colour through a theme's CSS",
  'say what the check really looks for: one play many times longer than its song',
  "the recap's check line never says verified (French, Portuguese, Arabic)",
  "word the kept list's Remove buttons as one text, test the server's lyrics and errors",
  'remember kept playlists by their key, not their library id',
  'list the folder once, count unknown sizes, free the worker after a panic',
  'no size said before the sealed link, and the rule for a higher cost',
  "bounds on a sealed link's cost, a typed wrong password, the size shown",
  "a merge journal that can't be written, and a stale book speed",
  'a merge pair whose old id is a song again is dropped',
  "reading a file's row as its song costs next to nothing and needs a file here",
  "read the playlists' keys once when merging where plays came from",
  "compare versions as sets, leave a renamed row alone, keep a moved file's song, write no guessed ISRC",
  'a scanned file links to a song only when it is nothing else yet',
  'put the sync direction back only when it stops imports',
  // Stable 2026-12: inner workings with nothing a listener can tell.
  'the file picker and the updater call Java through with_class too',
  "clear a failed call's Java exception before its thread detaches",
  'count a job interrupted for running too long as an overrun',
  "bound the song's text before searching other uploads",
  "take dropped files from the app's own page only",
  'send no pause to the embed where it is the only player',
  'keep the words centred where safe centring is unknown',
  'listen for output changes again after a listen that failed',
  'cut lines end at their own end right to left, and read a style over several lines',
  "leave a song's remembered lyrics unwritten when they haven't changed",
  "read one song from a Deezer, Apple Music or other service's link",
  "picked files, TCP flows and the interface list for sending files",
  "keep the file sending code out of the first screen",
  "a seek in a local file reaches the engine in whole ms",
  "a phone's page frozen off screen is no stall",
  "shapes drawn from their own module, launch budget 342 kB",
  "the unclosed-run flag only where theme code is built",
  "hear Google's refusals on WebKit, whose timings carry no status (#57)",
  "seal a password link one derivation at a time, and keep the keyboard from learning the password (#47)",
  "smaller .ltheme pictures, see-through and short JPEG (#54)",
  // The push of 2026-12-24: fixes to what no release carried yet, and the halves of features that have their own line.
  "Related, a playlist's details and new playlists on YouTube Music in the 19 languages",
  'Albums and Artists lead to what you saved on YouTube Music, and the first import speaks every language',
  'a song heard for the first time settles faster, its chorus is no longer far too loud for long',
  'signed out with nothing played yet, new albums come first',
  'as you type, the search itself comes first, then your best matches',
  'new releases, moods and genres, charts by country and the pages behind Show all are read from YouTube Music',
  'what YouTube Music relates to a song is read in two requests, and a refusal stops there',
  'Follow, subscribers and the artists fans like, in the 19 languages, the count written as each one does',
  '"Did you mean" and "Showing results for" speak every language',
  'the artists the account follows are read whole, and one can be followed or left',
  "an artist's page says who follows it, its own channel and the artists its fans like",
  'a list can start at a place in its song, under the name of its playlist',
  "YouTube Music's search answers with artists, albums and playlists too",
  'an identified song no longer shows twice when a catalog gives no code for it',
  "the top result isn't listed again under itself when your songs showed first",
  'your own songs no longer hide what was typed',
  "a playlist is only changed by the account seen to own it, checked just before, and an owner that couldn't be read is not called nobody",
  'a playlist YouTube Music may have made without answering is said so, before a second one is',
  'after a change of account, new releases by the artists the last one followed are gone',
  'a page wanted twice at once is asked for once',
  'the new albums keep their place while they load, and can be hidden with a right-click',
  'the moods no longer jump down when the new albums arrive',
  "the top result's name reads whole in a large text",
  'the playlists still come in when the welcome is closed during the sign-in, and an import cut short can be asked for again',
  'Cancel ends the import at once, each song counts once over every account, and a list cut short is named',
  'what a playlist change was refused for is said in your language',
  "Enter that ends a Japanese or Chinese word no longer saves a playlist's details",
  "a new playlist's name is checked as you type it, and its making is shown until it is done",
  "Back finds the results whole, and an identified song isn't shown twice",
  'closing Legato no longer writes a network warning in the diagnostics',
  'the next song keeps its known loudness after a long session',
  "a file that can't be opened for now is measured later, not taken for silent",
  'an empty answer is asked again next time instead of being kept for hours',
  'a playlist played from its menu is found again in Pick up where you left off',
  "turning the webcam scan on asks under the setting's own name",
  'turning the webcam scan on from Add music calls the setting by its name in Settings',
  "the webcam setting says it also scans a friend's code in Add music",
  'your week writes its times as the rest of the page',
  'a long name takes two lines on the tile, and big text no longer overlaps in the shortcuts',
  "nothing moves on a newcomer's Home when YouTube Music's shelves land",
  "the tile starts at the place a song was left, plays its own queue, and leaves a room's song alone",
  'a daily mix turns each morning, stays the same while it plays, and keeps your new likes',
  'the Volume normalisation offer says songs play at the same volume',
  "a theme that hid an artist's YouTube Music shelves still hides the artists their fans like",
  'Follow checks the account at the write itself, and a list too long to read is asked once',
  "a page's header can be drawn to text again, as YouTube Music's list test does",
  "a YouTube Music page's cover takes the size its header gives",
  "Save shows only for the page's own list, and saves to the account that opened it",
  'what was read with one YouTube Music account is forgotten when another signs in',
  'songs no longer overlap with very large text',
  "back from Show all, YouTube Music's rows keep a few cards again",
  'the top result shows after a second at most when YouTube Music is slow, and no longer changes',
  'Follow never writes to another account than the one its button speaks of',
  'each picture you share has an address of its own',
  'a picture you just shared stays there for the app you gave it to',
  'a request is whole in time, and connections are counted',
  "a room answers a listener's pings at a steady pace",
  'a typed code stops after five wrong answers',
  "an album's page draws its cover at the size the shared header gives",
  'a pasted list says it is being imported until it is done',
  "what Add music's field says is what it does, for several links, a shared song and a long list",
  "messages name Add music's sources as its page does",
  "a YouTube Music page's songs can be dragged, added and liked like the library's",
  "a page says when some of its list's songs could not be read, with Try again",
  'a setting with no control keeps its words in sight, and an alarm with no day says so without pointing at it',
  'the page no longer scrolls on into an empty space under itself',
  'the same title, sections and empty page as everywhere else',
  'Try again shows the page is loading',
  "the playlists' tiles start with the other rows, their arrows over the ends",
  'a compact row on two lines has a cover of its height',
  'the message about a playlist that just changed says playlist and addresses you like the rest',
  'the sections stay in a column beside the page, and Appearance starts with the theme',
  'leaving the version picker is not a new search, the finished import still opens',
  'Add-ons has one title, and its headings match the other pages',
  'block titles line up whether or not they have a button beside them',
  'one main button per card on Add music',
  'small buttons have the small text they were meant to have',
  "the keyboard's focus ring is whole on the list of sections",
  'Undo gives Shuffle back too, shows only when something of yours is lost, and goes away with the queue it was offered over',
  "the icon's shortcuts follow the phone's language, the status bar's icons light or dark",
  'an empty smart playlist looks like any empty page, Done is no longer blue, the editor fits a narrow screen',
  "your own playlist's buttons stay on one line where songs can be kept offline",
  'no sliver of a cut third line under a long album name',
  "a block's title is no longer cut when the text is made larger",
  'measuring the library in the background never holds it at the slowest disk speed',
  'what makes the first letter fast is made when the search field is first used, not for everyone at launch',
  "the app loads less at launch: profile forms, the lock screen, Up next's and smart playlists' menus and the room pill come when asked",
  'the top result is found faster in a very large library',
  'importing a playlist file reads the local paths only, not every song',
  'receiving a song looks up that song only, not every file of the folder',
  // Beta after v1.3.646: fixes to what was never out, and the same thing said twice.
  'a picture set in a theme names its pictures itself',
  "a theme's CSS left open or written in escapes is cleaned as the browser reads it",
  'the volume mixer names Legato during a blind test too',
  "a rating taken off a copy of a song no longer takes the song's own stars away when the two become one",
  'the empty player bar keeps its height when a song starts, at every text size',
  'Back finds the search a link was pasted over, its results still there',
  'a canceled import says canceled, even when the request on its way then fails',
  'a direct link nobody waits for any more closes',
  'a music server that answers with no songs at all no longer empties the library',
  'the empty player bar says its whole hint, on two lines, and Arabic is cut at its end',
  'Ukrainian reads like a native app, one word per thing',
  'Legato says "ви" everywhere in Ukrainian',
  'Legato says "вы" everywhere in Russian',
  "a long question opens at its first lines, and a box's buttons on two lines hide nothing that has the focus",
  'Try again puts a pasted song in the playlist it was meant for, and a link pasted twice waits for its last answer',
  "the Live Editor names this output's equalizer when it is heard, and its switch stays while it is off",
  '"3 of 21 songs" reads right in Arabic, Russian, Ukrainian and Polish',
  'Hebrew says "one song" in words, not "1 song"',
  'lengths and All songs read right in Arabic for any number',
  "a channel found while another artist's page was being asked is not forgotten",
  "the Live Editor's tab carries its name",
  'the year of a month passes the type check',
  'a song played on several days is picked once, and a screen reader says the day of its first song',
  'the months of the YouTube Music history are said in your language',
  "the automatic sync reads again every playlist it can't be sure of",
  'a playlist by someone named "3 songs" is no longer taken to hold three',
  "counted texts keep their language's plural rules instead of building them at each row",
  "in Arabic and Hebrew, an import's progress stays beside its words, not on the other side of the service's name",
  "the fade graph reads on a phone, in large text and in Arabic, its shapes' names never on each other",
  // Beta after v1.3.780.
  "the reason a song's info isn't saved shows in your language",
  "why a song's info could not be written in its file is said in your language",
  'an edited song keeps the day it was created on Windows',
  'two programs editing the same song never share its copy',
  'a damaged file is never taken for an MP3 against its name',
  'the copy left by an edit cut short is cleared at a later scan',
  'editing a link to a song edits the song and keeps the link',
  'a track number taken off shows none, not 0',
  'a new cover comes before the other pictures of the file',
  'the year of a FLAC or Ogg that had it under another name is shown once changed',
  'a WAV without its size, or with unknown data after its tag, is refused',
  'a new cover in an M4A whose old one has a name is shown',
  "an edited file takes the original's place only once every byte of its sound is proven the same",
  'a file that is no MP3, or an MP3 with two tags, is refused instead of broken',
  'a made-up M4A or FLAC can no longer fill the stack or the memory',
  'editing an Ogg joined to another one, or with a damaged page, leaves the rest of it alone',
  'Pause pressed as the first file of a session starts is heard',
  "YouTube's own Play is heard the first time after a second press on Pause, or the sleep timer",
  'a video paused on its own controls stays paused when the network comes back',
  "Next right after a pause, in a song's first seconds, always plays",
  'Next then Pause on files lets out nothing of the song that was paused before',
  'Next pressed on dropped files as they pause plays the next one',
  'headphones unplugged as a file starts pause it too',
  'a song that ends as a call pauses it leaves the next one to play once the call is over',
  "a station that can't play is said in plain French",
  'the notifications to show read “Toutes” in French, no longer “Tous”',
  "the diagnostics keep YouTube's code when its own page refuses a video",
  'what your music server answers is shown again, in its own words',
  'a sound output another app keeps, a device that is off and a read-only disk are said for what they are',
  "a song paused while YouTube's own page loads stays paused, however slow the page",
  "a song that plays on YouTube's own page starts once the network is back, instead of another version of it",
  "a song restored paused on YouTube's own page makes no sound before you press Play",
  'the fades that follow the tempo sit with the other fades, no longer under Clicks',
  'the mini player no longer covers the last row of the TV home',
  'an album on a slow disk or a network share plays within a second, and its rows no longer move once shown',
  'Ctrl+, opens Settings with Caps Lock on, on AZERTY, and a shortcut saved on a key of its own still works',
  "a shortcut for everywhere can be made of Shift and a mark again, and of AZERTY's comma",
  'Play tries a preview again when it could not be loaded, instead of showing it playing in silence',
  'a song left midway whose file is gone since is not counted as listened to when you come back to it',
  "each song that can't be played is said at its own turn, one of your music server too",
  'a sound output that goes still again and again is said, no more opened again every 5 seconds for ever',
  "the song's place no longer shows 0:00 while a stuck sound output is opened again",
  'no heading left over nothing on Linux',
  'French says vous everywhere',
  "Next on the last song, as it is still being measured, leaves the queue's place on it",
  // Since v1.3.909: fixes to what was never out, and one line for all the damaged files.
  "Now Playing's bars show what is played and what is left on any cover",
  'on the phone every panel of Now Playing closes with the same cross',
  'after a very long call, the song no longer says it plays after it',
  'High contrast keeps its strong lines and bars in Now Playing',
  'in a very low window the Show switch leaves the video its place, never over the top bar or the visualizer',
  "the Live Editor's switches show their knob again when on",
  'a slow start no longer loses the keys set before the update',
  'a phone without a Legato widget is never woken for one, and keeps no song for it',
  'a PC that sleeps as Legato starts no longer finds a box that says its window is stuck',
  'a window that keeps failing no longer leaves its song on Discord',
  'the box about a window that keeps failing never opens twice',
  "Up next's menu and Customize Home on a PC stay as they were, the moves by menu are the phone's",
  'an MP4 with a text beside its music is never taken for a damaged one',
  'a damaged Ogg song can no longer hold up the ones after it',
  'a WAV whose texts are damaged is refused before it is read',
  'a song whose ID3 tag is damaged is refused before it is read',
  'a damaged FLAC song is refused before it is read',
  'a damaged Ogg song is refused before it is read',
  'a FLAC song still being copied is no longer read to its end before it is refused',
  "on Windows, an output whose id can't be read is left silent when it stops, not swapped for the speakers",
  'the songs ahead wait a minute after a failed lookup, whatever the host does with the queue',
  "one failed search no longer makes a library file's import look again for every song YouTube doesn't have",
  'the word about a sound output goes by itself once one plays again',
  "your files play on after a call: the phone's sound is no longer given back as the call starts",
  "the phone's sound is asked for again when Android refused it, and as the playback service starts again while a song plays",
  'a pause pressed, or headphones unplugged, just as a call pauses the music holds once the call ends',
])
/** Subjects already in the history worth telling, in a developer's words: said in the reader's. */
const REWORDED = new Map([
  ['no "No results" while a pasted link\'s song is being added','a pasted link no longer shows “No results” while its song is added'],
  ['Variety in Settings, a Shuffle line in the bench, the measured numbers', 'a Variety setting for what plays next'],
  ['one pure score for what plays next: profiles, z-scores, an explore dose and a diversity re-rank', 'better picks for what plays next, with some discovery and more variety'],
  ['album and artist pages load on their first visit, the launch JS back under its budget', 'album and artist pages load on their first visit, for a quicker launch'],
  ['a plugin can show what plays on Discord, checked in Rust', 'a plugin can show what plays on Discord'],
  ['a Discord link pasted or dropped is checked and fetched in Rust, its kind read from its bytes', 'a Discord link can be pasted or dropped in'],
  ['names that contain a comma (Tyler, The Creator) stay one artist, in the front end and in Rust', 'names that contain a comma (Tyler, The Creator) stay one artist'],
  // Stable 2026-12.
  ["the watch page's calls reach Rust in the order asked, so a song change cannot close the page it opens", 'a song change no longer closes the video it just opened'],
  ["checks for what a real history can't hold", "the recap checks for plays a real history can't hold"],
  ['the Tilted launcher and notification icons on Android', 'a new launcher and notification icon on Android'],
  ['the Tilted app icon on Windows, its own drawing at each small size', 'a new app icon on Windows, drawn for each small size'],
  ['the Tilted mark in the app', 'the new logo in the app'],
  ['the hint alone is no list: one Escape leaves the field, no empty listbox', 'one Escape leaves the search field when only its hint shows'],
  ['see an end said late, and stop the first speaker when another is picked', 'a cast song ends on time even when the speaker says so late, and picking another speaker stops the first'],
  ['drop the app-key path from the interface, and say so once', 'Spotify needs no app key any more: playlists come in through Exportify, and the app says so once'],
  ["the resume points and the books' speeds follow a song that was folded into another", "a song merged into another keeps its resume point and audiobook speed"],
  ['folding a song no longer overwrites a change made on the other PC', 'merging songs no longer overwrites a change made on your other PC'],
  ['a file folded into its song is not brought back as a song of its own by an older PC', 'a file merged into its song no longer comes back as a song of its own from an older PC'],
  ['a song folded into another keeps its editor versions and shows once in a playlist', 'a song merged into another keeps its Live Editor versions and shows once in a playlist'],
  ['a file naming another version, or a cover by a known artist, links to nothing', 'a file of another version, or a cover by a known artist, is no longer linked to the wrong song'],
  ['mirror what styles placed physically, keep time axes and left/right sliders', 'right-to-left languages mirror the whole layout, time axes and sliders kept as they are'],
  ['take drops in the page on Windows, so a link dragged from Discord is accepted', 'a link dragged from Discord can be dropped on the window'],
  ['after a player error, the next video gets a new page', 'after a player error, the next video plays normally'],
  ["the A–B loop turns back on its own clock, not on YouTube's reports alone", "the A–B loop turns back on time with YouTube songs"],
  ["a scan keeps another PC's file songs and their listens, and syncs stop toasting", "a scan keeps the songs and listens of your other PC's files, and each sync no longer shows a message"],
  ["a title whose right side is only bracketed tags is no credit", "a title ending only in bracketed tags no longer gives a wrong artist"],
  // The push of 2026-12-24.
  ['the arrows go from result to result, and up from the first to the search field', 'in the search, the arrow keys go from result to result, and up from the first to the field'],
  ['New from your artists also covers the artists you follow on YouTube Music, ten more each day in turn', '“New from your artists” also covers the artists you follow on YouTube Music'],
  ['your recent searches and artists before you type, one sentence and one button when nothing is found', 'the search shows your recent searches and artists before you type'],
  ['one chip a kind, and one menu for where to look', 'search results are filtered by kind, with one menu for where to look'],
  ["one list a kind, yours and the catalogs' together, and nothing shown moves", "search results show one list a kind, your songs and the catalogs' together, and nothing moves once shown"],
  ['the top result is one line over the songs, and Enter again plays it', "the search's top result plays with a second press on Enter"],
  ['the right answer comes first, and each song once', 'the search puts the right answer first, and each song once'],
  ['your week moves to Stats, once, on a Home nobody arranged (defaults v13)', 'your week is in Stats now, unless you arranged Home yourself'],
  ['the top result has a right-click menu', "the search's top result has a right-click menu"],
  ['Volume normalisation offered once to who has it off', 'Legato offers Volume normalisation once when it is off'],
  ["the library's loudness measured ahead, a few files at a time on mains power", "your files' loudness is measured ahead, a few at a time while the PC is plugged in"],
  ["its last button stays in sight in a window of the default size, and an import's song name is centred in Arabic", "the welcome's last button stays in sight in a window of the default size"],
  ["a click, a tap or Enter on a result's row plays it, as in every list", 'a click, a tap or Enter on a search result plays it, as in every list'],
  ['a code only pairs with the device that shows it', 'pairing two devices is stricter about codes'],
  ['titles have room on the phone, days stand out, large text no longer overlaps, a failed read can be tried again', 'in History, titles have room on the phone, days stand out, and a failed read can be tried again'],
  ['no hole in the figures, charts without the playback blue, a tap plays a top song, a failed read says so', 'in Stats, a tap plays a top song, the figures leave no hole, and a failed read says so'],
  ['Albums shows two covers a row', 'on a phone, Albums shows two covers a row'],
  ['long episode titles have room, dates in your language, opening a feed shows it is under way', 'in Podcasts, long episode titles have room and dates are in your language'],
  ['plugins, casting, the A–B loop, lyrics timing and updates really wait for the first screen, with a test that says so', 'the app opens sooner: plugins, casting, lyrics timing and updates wait for the first screen'],
  ['dropping files on the window reads the local paths only, not every song', 'dropping files or importing a playlist file is faster in a large library'],
  ['the engine sleeps while nothing is loaded', 'the sound engine sleeps while nothing is loaded'],
  // Beta after v1.3.646.
  ['Russian reads like a native app, one word per thing', 'Russian and Ukrainian say “вы” and “ви” everywhere, with one word per thing'],
  ['a relay that takes the connection and says nothing is given up after ten seconds', 'joining a listening room over the internet no longer waits for ever on a server that says nothing'],
  ['a list that came cut short, or moved while it was read, never takes songs away', "a music server's list that comes cut short never takes songs away"],
  ["a song list or lyrics file whose letters can't be told is refused with a word, never brought in with wrong names", "a playlist file in an old encoding Legato can't read is refused with what to do, never brought in with wrong names"],
  ['a song list or lyrics file in UTF-16 or an old Windows encoding is read with its accents', 'playlist and lyrics files saved by older Windows programs keep their accents'],
  ["sky blue stays with what plays: reading a folder, listening and the blind test are neutral, the fade graph's labels larger", 'sky blue stays with what plays, and the fade graph reads on a phone and in large text'],
  ['in the lowest window the library no longer comes out over the player bar', 'in a very low window the library no longer covers the player bar'],
  ['in the lowest window the sidebar scrolls down to the library, and the microphone stays in the search field', 'in a very low window the sidebar scrolls down to the library'],
  ["Identify a song, from the microphone's menu, starts listening on any page, in sight", "Identify a song, in the microphone's menu, listens at once from any page"],
  ['the automatic sync reads only the YouTube Music playlists that may have changed', 'the automatic sync asks YouTube Music only for the playlists that may have changed'],
  ["a plugin's timer set again at zero no longer keeps a processor core busy", 'a plugin can no longer keep a processor core busy with a timer'],
  ['in Arabic and Hebrew, a count after a Latin name stays beside its word', 'in Arabic and Hebrew, a number stays beside its word'],
  // Beta after v1.3.780.
  ["editing a song's info keeps every other field of the file", "editing a song's info or lyrics changes only that in its file: ratings, custom fields and chapters written by other apps stay"],
  ['an Opus named .ogg shows its tags, and a file with two covers the one edited', 'an Opus file named .ogg shows its title, artist and cover'],
  ['a file paused and played again in a moment goes on to the next song at its end, and stays paused when paused twice', 'Pause, Play and Next pressed in a hurry always end on what you pressed last'],
  ['a song paused as it loads or waits for data never starts by itself, however late YouTube is', 'a song paused while it loads never starts by itself, however slow the connection'],
  ["Play pressed before YouTube's player is there is heard at once, no longer six seconds later", 'Play pressed right as Legato opens is heard at once'],
  ['a song YouTube only plays on its own page keeps its video when it is the first one played', 'a song YouTube only plays on its own page keeps its own video, and waits for the network instead of changing to another version'],
  ["a pause while the room's next song is looked for holds, yours until Catch up and the host's until they play", "a pause in a listening room holds, even while the room's next song is looked for"],
  ['music stopped during a count-in, or while the Music Detector listens, no longer starts by itself after it', 'music stopped during a count-in, or while the Music Detector listens, no longer starts again by itself'],
  ["a sound output that fails without a pause no longer fills the system's log", "on Linux, a sound output that fails no longer fills the system's log"],
  ["the music stops when the window's page loads again, instead of playing on with nothing to pause it", "when Legato's window has to load again, your queue comes back paused, instead of the music playing on under an empty bar"],
  ['a file that can’t be played is said in a word when its turn comes, no more in a banner while another song plays', "a song that can't be played, from your files or your music server, is said in a word when its turn comes, no more in a banner while another song plays"],
  ['the next song plays at its own pitch and length, whatever its sample rate', 'a song no longer plays too fast, too slow or off pitch after one of another sample rate'],
  ['a place picked in a song just clicked is kept while its loudness is measured', 'a place picked in a song you just clicked is kept'],
  ['the keys shown in Settings are the keys that work, on AZERTY and every other keyboard', 'the shortcuts shown in Settings are the ones that work, on AZERTY and every other keyboard'],
  ["the hover buttons no longer take the title's room in a narrow list", "a song's buttons no longer cover its title in a narrow list"],
  ['a damaged MP4 or Apple Lossless song is refused before it is read', 'a damaged song file is refused before it is read'],
  ['a dialog opened from a page is centred on the window, its veil over all of it', "a box opened from a page stands in the window's middle"],
  ["the empty part of every bar is seen on any theme, light, dark or one's own", 'song, volume and progress bars are seen whole on any theme, not only their filled part'],
  ['the search field at the top has the edge every field has', 'the search field at the top stands out from the page'],
  ['every slider shows its thumb, one at zero included', "Settings' sliders always show where they stand, even at zero"],
])
/** A commit's line, when listeners should read it: feat, fix and perf, minus what only the code's readers care about. */
function itemOf({ subject, login }) {
  const parts = /^(feat|fix|perf)(?:\(([^)]*)\))?!?:\s*(.+)$/.exec(subject.trim())
  if (!parts || HIDDEN_SCOPES.has(parts[2]) || DEVELOPER_WORDS.test(parts[3]) || INTERNAL_SUBJECTS.has(parts[3])) return []
  const said = REWORDED.get(parts[3]) ?? parts[3]
  const by = login ? ` by @${login}` : ''
  return [{ kind: parts[1], login, line: `- ${said[0].toUpperCase()}${said.slice(1)}${by}` }]
}

/**
 * What a release says of its commits (`{ subject, login }`), twice: `page` for its page on GitHub, laid out like
 * GitHub's own notes, and `feed` for the app's update card (latest.json), the same as headings and "- " lines so that
 * every installed version reads it (`features/update/notes.ts`). `previous` and `tag`: the changelog's two ends, no link
 * without a previous release.
 */
export function notesFrom(commits, { previous, tag } = {}) {
  const items = commits.flatMap(itemOf)
  const grouped = KINDS.flatMap(([kind, title]) => {
    const lines = items.filter((item) => item.kind === kind).map((item) => item.line)
    return lines.length ? [[`### ${title}`, ...lines].join('\n')] : []
  })
  const changes = grouped.join('\n\n') || 'Small fixes and improvements.'
  const changelog = previous && `https://github.com/${REPOSITORY}/compare/${previous}...${tag}`
  const mentions = [...new Set(items.flatMap((item) => (item.login ? [`@${item.login}`] : [])))]
  const sections = (...parts) => parts.filter(Boolean).join('\n\n')
  return {
    feed: sections(changes, changelog && `### Full Changelog\n- ${changelog}`, mentions.length && ['### Contributors', ...mentions.map((mention) => `- ${mention}`)].join('\n')),
    page: sections(`## What's Changed\n${changes}`, changelog && `**Full Changelog**: ${changelog}`, mentions.length && ['## Contributors', ...mentions].join('\n')),
  }
}

/** The commits of a `git log` range with their authors' logins (`authors`: hash → login, from `authorsBetween`). */
export function commitsIn(range, authors) {
  const log = execFileSync('git', ['log', '--no-merges', '--format=%H %s', range], { encoding: 'utf8', maxBuffer: 1 << 26 })
  return log
    .split('\n')
    .filter(Boolean)
    .map((line) => ({ subject: line.slice(line.indexOf(' ') + 1), login: authors.get(line.slice(0, line.indexOf(' '))) }))
}

/** Hash → GitHub login for the commits between two refs, as GitHub's compare links them to accounts. Throws without
 *  `gh`, its sign-in or the network. */
export function authorsBetween(previous, head) {
  const pairs = execFileSync('gh', ['api', '--paginate', `repos/${REPOSITORY}/compare/${previous}...${head}?per_page=100`, '--jq', '.commits[] | select(.author.login) | .sha + " " + .author.login'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 })
  return new Map(
    pairs
      .split('\n')
      .filter(Boolean)
      .map((pair) => pair.split(' ')),
  )
}

/** The authors, or `otherwise` with a warning: a release never fails for want of its "by". */
export function authorsOr(otherwise, previous, head) {
  if (!previous) return new Map()
  try {
    return authorsBetween(previous, head)
  } catch (error) {
    console.warn(`No authors from GitHub: ${String(error.stderr || error.message).trim()}`)
    return otherwise
  }
}

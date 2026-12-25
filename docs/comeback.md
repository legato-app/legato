# Back in the app

The owner's ask (2026-11-30, plan-v2 "Back in the app"): on the phone above all, coming back to Legato rebuilds it instead of
showing it as it was left. Android may end a process in the background, and nothing prevents it; what we can do is put
everything back. The measure slice (2026-11-30) logs which case happened ("back on screen" lines in the diagnostics).

## What already came back before this work
- The screen, Now Playing open or not, and the Back stack (`app/screen.ts`), when Settings › General › "Reopen where you
  left off" is on (default on).
- The queue at its position (`features/player/session.ts`), when "Resume playback" is on (default on).
- Not the scroll (memory only, `app/scrollMemory.ts`), not the Search page (not in the restorable views).

## Decided alone (2026-12-16, the owner asleep; easiest undo: revert the slice)
- **A comeback is not a launch.** Three cases count as one:
  1. Android ended the process and the user came back through Recents: Android recreates the activity with its saved
     state (`savedInstanceState != null` in `MainActivity.onCreate`). The activity then sets `window.legatoComeback`
     before the app's page runs (a document-start script, app origin only). Opened from the launcher after a swipe out
     of Recents, Android gives no saved state: a normal launch.
  2. The page loaded again in a process that lived on (a WebView that reloaded its page, a reload on the desktop): the
     page finds its own `sessionStorage` mark, which lives as long as the WebView's tab and no longer.
  3. The page's own process died (a phone short of memory): the app used to go down with it. `MainActivity.pageGone` builds
     the activity again, the first case then applies.
- **A comeback restores exactly, whatever the launch settings** ("Reopen where you left off", "Resume playback", "Open
  on"), as the first launch after an update already does: those settings say how a *launch* starts, and the user never
  launched anything.
- **The queue comes back paused** on a comeback, even if it played: sound starting by itself when the user only looked
  back at the app would surprise more than one tap on Play. (An update's relaunch keeps playing, as before.)
  The engine outlives the page: it is stopped first (`resumeSession`), also when there is no queue to bring back.
- **The scroll comes back** with the screen: the current page's and those of the pages in the Back stack, saved in the
  same stored screen (localStorage) as the page is left, as the screen goes off and as the page unloads. It also comes
  back on a normal launch with "Reopen where you left off" on: same screen means the same place on it.
- **The Search page comes back with its words** (slice 2), and its results are asked once again: one search, as the
  user's own; a refusal is handled like any other search (`searchpace`), never retried faster.
- Not restored: a dialog or menu that was open, a half-typed text field, a page's own filter or tab. Each would need
  its page's own saving; none was asked.

## The widgets after Android ended the app (2026-12-25)
- The queue and what plays it live in the page, and the page in the activity: no music without the window. Android starts
  `PlaybackService` again by itself a moment after a kill (`START_STICKY`): it only redraws the widgets at rest, the last
  song (`LastSong.kt`) with Play, then stops. No widget placed: no such start, and no song kept (the last widget removed
  deletes it).
- Play there opens Legato on that song, playing (the icon's Resume shortcut). A tap before that redraw does too: the
  button's foreground start is one Android allows from a widget, and the service opens the activity.
- The page still there (the service left after ten quiet minutes): Play plays without the window.

## What no longer needs a comeback
Changing the phone's text size, display size, wallpaper colors or a connected gamepad used to rebuild the activity, so the
page, and stop the song. The activity now handles every such change itself (the manifest's `configChanges`, whole list
checked by `ui/src/shared/androidShell.test.ts`); `MainActivity.onConfigurationChanged` passes the new text size to the
page.

## Slices
1. `S` Comeback detected (`app/comeback.ts`, the Kotlin flag), exact restore with the queue paused, the scroll saved and
   put back. Tests: `comeback.test.ts`, `screen.test.ts`, `scrollMemory.test.ts`.
2. `S` The Search page restorable, with its words.

Not tried on a phone: the Kotlin line is compiled by CI's Android check only. To check on the phone: open a long
playlist, scroll, open another app heavy enough for Android to end Legato (or Developer options › "Don't keep
activities"), come back through Recents: same page, same place, the queue paused where it was; the diagnostics say
"back on screen, page new".

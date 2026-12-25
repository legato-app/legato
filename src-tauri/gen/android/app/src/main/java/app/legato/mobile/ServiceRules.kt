package app.legato.mobile

// When PlaybackService may stop, and when it keeps the phone awake: pure, so tested without a phone (ServiceRulesTest).
// Times are elapsedRealtime ms.
object ServiceRules {
  // Music that stopped is given this long to come back (a pause, a call, a tunnel, a slow song): Android's own measure for
  // a playback service. Past it the service goes, and the phone sleeps.
  const val QUIET_MS = 10 * 60_000L

  // After Android ended the app: a new process, no page and no service of its own. Started by a widget's button, or by
  // Android itself (`restarted`: START_STICKY, a second or so after).
  fun unanswered(action: String?, restarted: Boolean, running: Boolean, pageThere: Boolean): Boolean = (action != null || restarted) && !running && !pageThere

  // Of those buttons, the ones that ask for music: only the page can play, so Legato opens.
  fun opens(action: String?): Boolean = action != null && action != "pause"

  // What a widget's play / pause button asks (`live`: the service is up and a song is loaded). Null: no page to ask, the
  // button opens Legato on the last song.
  fun playButton(live: Boolean, asked: Boolean, pageThere: Boolean): String? = when {
    live && asked -> "pause"
    live || pageThere -> "play"
    else -> null
  }

  // The last moment music was there or asked for, after what the page just said.
  fun lastMusic(before: Long, now: Long, wasPlaying: Boolean, playing: Boolean, wasWanted: Boolean, wanted: Boolean): Long =
    if (playing || wasPlaying || (wanted && !wasWanted)) now else before

  // Off screen and without music for long: nothing to stay for.
  fun idle(onScreen: Boolean, playing: Boolean, lastMusic: Long, now: Long): Boolean =
    !onScreen && !playing && (lastMusic == 0L || now - lastMusic >= QUIET_MS)

  // Playing, or music on its way (the next song loading, the network to come back): the CPU stays awake to start it.
  fun keepsAwake(playing: Boolean, wanted: Boolean, lastMusic: Long, now: Long): Boolean =
    playing || (wanted && now - lastMusic < QUIET_MS)

  // Android's sound (audio focus) is asked for as a song of our own engine starts, never again while it plays: lost to
  // another player, a second ask would take it back before the page has paused. `need`: media.ts `soundNeed`.
  fun asksSound(need: String, before: String): Boolean = need == "play" && before != "play"
}

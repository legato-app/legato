package app.legato.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.content.ContextCompat

// Music behind other apps: a media playback foreground service keeps the process alive (not frozen, not killed).
// MainActivity starts it while on screen; off screen, it stops once there has been no music for 10 minutes (ServiceRules).
// Its notification is a media one (previous, play / pause, next, heart, title, artist, cover) and a MediaSession serves the lock
// screen and headset buttons: every button goes back to the page (`MediaState`), which owns the queue.
class PlaybackService : Service() {
  private val tick = Handler(Looper.getMainLooper())
  private var session: MediaSession? = null
  private var wake: PowerManager.WakeLock? = null
  private var wifi: WifiManager.WifiLock? = null
  // Headphones unplugged or Bluetooth lost, said before the sound moves to the speaker: the page pauses (its setting decides).
  private val unplugged = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) MediaState.toPage("unplugged")
    }
  }
  // Android's sound (audio focus) for our own engine: files, servers, stations, previews. YouTube's player is Chromium's,
  // which asks for itself; Android sees two players, so ours gives it back before a video takes it (docs/playback.md).
  private var soundNeed = ""
  private var holdsSound = false
  private val soundRequest by lazy {
    AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
      .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
      .setAcceptsDelayedFocusGain(true)
      .setOnAudioFocusChangeListener({ change ->
        // A word of before it was given back says nothing any more.
        if (holdsSound) when (change) {
          AudioManager.AUDIOFOCUS_GAIN -> MediaState.toPage("sound:back")
          AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> MediaState.toPage("sound:away")
          // Android lowers most players by itself, never an AAudio one (ours).
          AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> MediaState.toPage("sound:low")
          AudioManager.AUDIOFOCUS_LOSS -> {
            holdsSound = false
            MediaState.toPage("sound:lost")
          }
        }
      }, tick)
      .build()
  }
  private val check = object : Runnable {
    override fun run() {
      val now = SystemClock.elapsedRealtime()
      val idle = ServiceRules.idle(MainActivity.onScreen, MediaState.playing, MediaState.lastMusic, now)
      // Off screen at least LINGER first: the devices sync's round as the app leaves (syncmode.ts) gets to finish.
      val off = now - MainActivity.leftAt
      if (idle && off >= LINGER) {
        // For the diagnostics: the page knows whether music was still wanted.
        MediaState.toPage("stopped")
        stopSelf()
      } else {
        hold()
        tick.postDelayed(this, if (idle) LINGER - off else 60_000L)
      }
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val action = intent?.getStringExtra(ACTION)
    getSystemService(NotificationManager::class.java)
      .createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.app_name), NotificationManager.IMPORTANCE_LOW))
    if (ServiceRules.unanswered(action, intent == null, MediaState.running, MediaState.pageThere)) {
      // A tap starts it as a foreground service: Android ends an app that then shows no notification.
      if (action != null) foreground()
      if (ServiceRules.opens(action)) {
        try {
          // Allowed for a moment after a tap on a widget. Refused: the widget at rest opens Legato by itself.
          startActivity(Links.place(this, "resume").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: Exception) {
        }
      }
      // The widgets still show the song of the app Android ended as playing: drawn at rest.
      Widgets.refresh(this)
      // This tap only: the app may be starting the service at the same moment.
      stopSelf(startId)
      return START_NOT_STICKY
    }
    MediaState.running = true
    action?.let { MediaState.toPage(it) }
    if (session == null) {
      session = MediaSession(this, "legato").apply {
        setCallback(object : MediaSession.Callback() {
          override fun onPlay() = MediaState.toPage("play")
          override fun onPause() = MediaState.toPage("pause")
          override fun onSkipToNext() = MediaState.toPage("next")
          override fun onSkipToPrevious() = MediaState.toPage("previous")
          override fun onCustomAction(action: String, extras: Bundle?) = MediaState.toPage(action)
          override fun onSeekTo(pos: Long) = MediaState.toPage("seek:$pos")
        })
      }
      MediaState.onChange = { tick.post { refresh() } }
      ContextCompat.registerReceiver(this, unplugged, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED)
    }
    if (!foreground()) {
      stopSelf()
      return START_NOT_STICKY
    }
    // Started again while a song already plays: the page has nothing new to say of it.
    followSound()
    tick.removeCallbacks(check)
    tick.postDelayed(check, 60_000)
    // Ended by Android: started again without an intent, only for the widgets (`unanswered`), the music can't go on without
    // the page. No widget: nothing to start again for.
    return if (Widgets.placed(this)) START_STICKY else START_NOT_STICKY
  }

  // False: Android refuses it.
  private fun foreground(): Boolean = try {
    val notification = build()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) startForeground(1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    else startForeground(1, notification)
    true
  } catch (e: Exception) {
    false
  }

  private fun followSound(need: String = MediaState.sound) {
    val audio = getSystemService(AudioManager::class.java)
    if (ServiceRules.asksSound(need, soundNeed)) {
      when (audio.requestAudioFocus(soundRequest)) {
        AudioManager.AUDIOFOCUS_REQUEST_GRANTED -> {
          holdsSound = true
          MediaState.toPage("sound:back")
        }
        // Played during a call: Android gives it as the call ends.
        AudioManager.AUDIOFOCUS_REQUEST_DELAYED -> {
          holdsSound = true
          MediaState.toPage("sound:away")
        }
        // Refused (Android 15 on: neither on screen nor in the foreground yet): asked again at the page's next word.
        else -> return
      }
    } else if (need.isEmpty() && holdsSound) {
      holdsSound = false
      audio.abandonAudioFocusRequest(soundRequest)
    }
    soundNeed = need
  }

  private fun refresh() {
    hold()
    followSound()
    try {
      getSystemService(NotificationManager::class.java).notify(1, build())
    } catch (e: Exception) {
    }
    Widgets.refresh(this)
  }

  // Screen off: the CPU and the Wi-Fi stay awake while a song plays or is on its way, so the page loads the next one in
  // time; both go as the music is paused. The time limit is a net, renewed by every change and the minute check.
  @Suppress("DEPRECATION")
  private fun hold(awake: Boolean = ServiceRules.keepsAwake(MediaState.playing, MediaState.wanted, MediaState.lastMusic, SystemClock.elapsedRealtime())) {
    if (awake && wake == null) {
      wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "legato:playback").apply { setReferenceCounted(false) }
      wifi = applicationContext.getSystemService(WifiManager::class.java)?.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "legato:playback")?.apply { setReferenceCounted(false) }
    }
    wake?.let { if (awake) it.acquire(10 * 60_000L) else if (it.isHeld) it.release() }
    wifi?.let { if (awake && !it.isHeld) it.acquire() else if (!awake && it.isHeld) it.release() }
  }

  private fun button(icon: Int, label: String, action: String, code: Int): Notification.Action {
    val pi = PendingIntent.getService(this, code, Intent(this, PlaybackService::class.java).putExtra(ACTION, action), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    return Notification.Action.Builder(Icon.createWithResource(this, icon), label, pi).build()
  }

  private fun build(): Notification {
    val title = MediaState.title
    val playing = MediaState.playing
    val position = if (playing) MediaState.positionMs + (System.currentTimeMillis() - MediaState.stamp) else MediaState.positionMs
    val cover = MediaState.cover
    val likeLabel = MediaState.likeLabel
    val heart = if (MediaState.liked) R.drawable.ic_heart_filled else R.drawable.ic_heart
    session?.let {
      it.setMetadata(
        MediaMetadata.Builder().apply {
          putString(MediaMetadata.METADATA_KEY_TITLE, title ?: getString(R.string.app_name))
          putString(MediaMetadata.METADATA_KEY_ARTIST, MediaState.artist ?: "")
          if (MediaState.durationMs > 0) putLong(MediaMetadata.METADATA_KEY_DURATION, MediaState.durationMs)
          if (cover != null) putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, cover)
        }.build()
      )
      it.setPlaybackState(
        // A video loading: playing at speed 0 (the bar holds still). As STATE_BUFFERING, Android 13 on may show a spinner
        // in place of the pause button.
        PlaybackState.Builder()
          .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_SEEK_TO)
          .setState(if (title == null) PlaybackState.STATE_NONE else if (MediaState.asked) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, position, if (playing) 1f else 0f)
          // Android 13 on draws the buttons from here, older ones from the notification's actions.
          .apply { if (likeLabel != null) addCustomAction(PlaybackState.CustomAction.Builder("like", likeLabel, heart).build()) }
          .build()
      )
      it.isActive = title != null
    }
    val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
    val b = Notification.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.ic_stat_legato)
      .setContentTitle(title ?: getString(R.string.app_name))
      .setContentIntent(open)
      .setOngoing(true)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
    if (title != null) {
      b.setContentText(MediaState.artist ?: "")
      if (cover != null) b.setLargeIcon(cover)
      b.addAction(button(android.R.drawable.ic_media_previous, getString(R.string.widget_previous), "previous", 1))
        .addAction(if (MediaState.asked) button(android.R.drawable.ic_media_pause, getString(R.string.widget_play_pause), "pause", 2) else button(android.R.drawable.ic_media_play, getString(R.string.widget_play_pause), "play", 3))
        .addAction(button(android.R.drawable.ic_media_next, getString(R.string.widget_next), "next", 4))
      if (likeLabel != null) b.addAction(button(heart, likeLabel, "like", 5))
      val style = Notification.MediaStyle().setShowActionsInCompactView(0, 1, 2)
      session?.let { style.setMediaSession(it.sessionToken) }
      b.setStyle(style)
    }
    return b.build()
  }

  override fun onDestroy() {
    // The check, and a refresh still to come (it would take the locks again).
    tick.removeCallbacksAndMessages(null)
    hold(false)
    followSound("")
    // Stopped: the widgets at rest (the last song, and Play). The song stays: nulling it here lost
    // its cover once the page spoke again (a new title clears the cover, and the page sends it once per song).
    MediaState.running = false
    Widgets.refresh(this)
    MediaState.onChange = null
    // Registered with the session.
    if (session != null) unregisterReceiver(unplugged)
    session?.release()
    session = null
    super.onDestroy()
  }

  companion object {
    private const val CHANNEL = "playback"
    private const val LINGER = 30_000L
    const val ACTION = "legato.action"
  }
}

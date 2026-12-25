package app.legato.mobile

import android.Manifest
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.view.ContextThemeWrapper
import android.view.View
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.File
import java.lang.ref.WeakReference
import java.lang.reflect.Field
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.roundToInt
import org.json.JSONArray

class MainActivity : TauriActivity() {
  // Your devices on the same Wi-Fi (mDNS): Android drops multicast packets unless an app holds this lock.
  private var multicast: WifiManager.MulticastLock? = null
  private var web: WebView? = null

  // Android's folder picker (LegatoFolder): registered before the activity starts, as Android asks; its answer goes to
  // the page that asked (one question at a time, shared/bridge.ts).
  private var folderReply: JavaScriptReplyProxy? = null
  private val folderPicker = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { picked ->
    folderReply?.postMessage(FolderTree.answer(this, picked))
    folderReply = null
  }

  // wry's own field for its WebView (private), emptied once the WebView is made: wry then never pauses it as the app
  // leaves the screen. Paused, Chromium paused YouTube's video; resumed at once, it still cut the music a moment (the
  // owner's report, 2026-11-04). Null: a wry without that field, its pause undone at once (onPause).
  private val wryWebView: Field? = WryActivity::class.java.declaredFields.firstOrNull { it.type == RustWebView::class.java }?.apply { isAccessible = true }

  // wry's Back reads that field: the page's own (PageBack) while it's emptied.
  override val handleBackNavigation: Boolean
    get() = wryWebView == null

  // Android recreated this activity from its saved state: the user came back (Recents) to an app it had ended. Read by
  // onWebViewCreate (later than this line) to tell the page (ui/src/app/comeback.ts, docs/comeback.md).
  private var comeback = false

  override fun onCreate(savedInstanceState: Bundle?) {
    comeback = savedInstanceState != null
    keepCrashes()
    keepLastExit()
    shown = WeakReference(this)
    // The page of an activity before this one is gone: a link waits for the new one.
    Links.newPage()
    // Not an activity built again, nor a return from Recents: Android gives those the first intent once more.
    if (!comeback && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) Links.take(this, intent)
    Links.forgetPictures(this)
    Links.shortcuts(this)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // Edge to edge (forced from Android 15): the page keeps clear of the bars, the cutout and the keyboard.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content)) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
    multicast = wifi.createMulticastLock("legato-devices").apply {
      setReferenceCounted(false)
      acquire()
    }
  }

  // Legato already runs (singleTask): a link opened or a text shared into it.
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    Links.take(this, intent)
  }

  // A line in the diagnostics file, in the format music_core::diag::parse_line reads: for what never reaches the Rust log.
  private fun log(level: String, words: String, detail: String) {
    try {
      val time = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT)
      time.timeZone = TimeZone.getTimeZone("UTC")
      val line = detail.replace('\n', ' ').replace('\r', ' ').take(1600)
      File(applicationInfo.dataDir, "diagnostics.log").appendText("${time.format(Date())} $level android $words | $line\n")
    } catch (e: Throwable) {
    }
  }

  // A Java crash (a plugin's or ours): its first frames, so Copy diagnostics shows them after the restart.
  private fun keepCrashes() {
    val previous = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, error ->
      val lines = ArrayList<String>()
      var cause: Throwable? = error
      while (cause != null && lines.size < 30) {
        lines.add(cause.toString())
        for (frame in cause.stackTrace.take(8)) lines.add("at " + frame)
        cause = cause.cause
      }
      log("ERROR", "app crashed", lines.joinToString(" / "))
      previous?.uncaughtException(thread, error)
    }
  }

  // Why Android ended the processes before this one (Android 11 on), once a process: its numbers are ApplicationExitInfo's
  // (reason 3 = short of memory, 10 = the user's swipe or force stop). Two: the last may only have redrawn the widgets.
  private fun keepLastExit() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || exitKept) return
    exitKept = true
    for (last in getSystemService(ActivityManager::class.java).getHistoricalProcessExitReasons(null, 0, 2).reversed()) {
      log("INFO", "the last run ended", "reason ${last.reason}, importance ${last.importance}, ${Date(last.timestamp).toInstant()}, ${last.description ?: ""}")
    }
  }

  // The page's process died (short of memory, or a crash), told by wry's client (.cargo/config.toml): unhandled, Android
  // ends the app with it. The activity is built again with a new page, a comeback (docs/comeback.md). Again within a
  // minute: Android's way, never a loop.
  fun pageGone(crashed: Boolean): Boolean {
    val now = android.os.SystemClock.elapsedRealtime()
    val again = pageGoneAt != 0L && now - pageGoneAt < 60_000
    pageGoneAt = now
    log("ERROR", "the page's process is gone", (if (crashed) "crashed" else "ended by Android") + (if (again) ", again within a minute" else ""))
    if (!again) recreate()
    return !again
  }

  // wry puts its WebView on screen here, after onWebViewCreate: in a frame that keeps its window shown (KeepVisible).
  override fun setContentView(view: View?) = super.setContentView(if (view is WebView) KeepVisible(this).apply { addView(view) } else view)

  // YouTube's player stops when its page is hidden, as the app leaves the screen: in YouTube's frames only, the page
  // always says visible (the owner's choice, 2026-11-03, against YouTube's terms: background play is Premium's), the
  // WebView's window stays shown (setContentView) and wry never pauses the WebView (wryWebView), or Chromium pauses the
  // video itself.
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    web = webView
    Links.newPage()
    wryWebView?.let {
      it.set(this, null)
      onBackPressedDispatcher.addCallback(this, PageBack())
    }
    runOnUiThread {
      if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
        WebViewCompat.addDocumentStartJavaScript(webView, VISIBLE, YOUTUBE)
        // Before the app's page runs: a comeback restores everything, whatever the launch settings.
        if (comeback) WebViewCompat.addDocumentStartJavaScript(webView, "window.legatoComeback = true", APP)
      }
      // The app's own page only (never YouTube's frames) tells what plays and takes the buttons back.
      if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
        WebViewCompat.addWebMessageListener(webView, "LegatoMedia", APP) { _, message, _, _, reply ->
          message.data?.let { MediaState.fromPage(this, it, reply) }
        }
        // Links from other apps, given once the page is ready for them, and Android's share sheet.
        WebViewCompat.addWebMessageListener(webView, "LegatoLinks", APP) { _, message, _, _, reply ->
          message.data?.let { Links.fromPage(this, it, reply) }
        }
        // Music Detector: Android's microphone permission, asked as it first listens; Legato's app info for a refusal.
        WebViewCompat.addWebMessageListener(webView, "LegatoMic", APP) { _, message, _, _, reply ->
          when (message.data) {
            "ask" ->
              if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) reply.postMessage("yes")
              else requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO)) { granted -> reply.postMessage(if (granted == true) "yes" else "no") }
            "settings" -> startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
          }
        }
        // Android 17's local network permission (your devices' sync, pairing, listening rooms): "ask" asks as one
        // starts, "check" only says whether it is allowed (no dialog: the page warns when sync is on and it is not).
        // "yes" at once below Android 17 (API 37), where nothing blocks the network. A refusal opens Legato's app info
        // through LegatoMic's "settings".
        WebViewCompat.addWebMessageListener(webView, "LegatoNetwork", APP) { _, message, _, _, reply ->
          val allowed = Build.VERSION.SDK_INT < 37 || checkSelfPermission(LOCAL_NETWORK) == PackageManager.PERMISSION_GRANTED
          when (message.data) {
            "check" -> reply.postMessage(if (allowed) "yes" else "no")
            "ask" ->
              if (allowed) reply.postMessage("yes")
              else requestPermissions(arrayOf(LOCAL_NETWORK)) { granted -> reply.postMessage(if (granted == true) "yes" else "no") }
          }
        }
        // Music on this phone: Android's permission to read its songs (asked, or only checked at launch), then the
        // folders they're kept in; "no" when refused.
        WebViewCompat.addWebMessageListener(webView, "LegatoMusic", APP) { _, message, _, _, reply ->
          val read = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO else Manifest.permission.READ_EXTERNAL_STORAGE
          val answer = { granted: Boolean -> reply.postMessage(if (granted) musicFolders() else "no") }
          val has = checkSelfPermission(read) == PackageManager.PERMISSION_GRANTED
          when (message.data) {
            "check" -> answer(has)
            "ask" -> if (has) answer(true) else requestPermissions(arrayOf(read)) { granted -> answer(granted == true) }
          }
        }
        // A folder of the user's choice: the songs permission first (the scan reads by path), then Android's folder
        // picker; "no" when refused, "cancel" when nothing was picked, else the tree (FolderTree.answer).
        WebViewCompat.addWebMessageListener(webView, "LegatoFolder", APP) { _, message, _, _, reply ->
          if (message.data != "pick") return@addWebMessageListener
          val read = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO else Manifest.permission.READ_EXTERNAL_STORAGE
          val pick = {
            folderReply = reply
            try {
              folderPicker.launch(null)
            } catch (e: Exception) {
              // No picker on this phone (some cut-down builds).
              folderReply = null
              reply.postMessage("cancel")
            }
          }
          if (checkSelfPermission(read) == PackageManager.PERMISSION_GRANTED) pick()
          else requestPermissions(arrayOf(read)) { granted -> if (granted == true) pick() else reply.postMessage("no") }
        }
      }
    }
  }

  // Where a phone keeps songs: its Music and Download folders, as a JSON list of paths (Rust drops a missing one).
  @Suppress("DEPRECATION")
  private fun musicFolders() =
    JSONArray(listOf(Environment.DIRECTORY_MUSIC, Environment.DIRECTORY_DOWNLOADS).map { Environment.getExternalStoragePublicDirectory(it).absolutePath }).toString()

  // On screen: the playback service may start (Android 12 refuses it from the background); it stops itself once off
  // screen and silent.
  override fun onResume() {
    super.onResume()
    onScreen = true
    try {
      startForegroundService(Intent(this, PlaybackService::class.java))
    } catch (e: Exception) {
    }
    // An update downloaded off screen, or back from Android's "Install unknown apps" page: its installer now.
    ApkInstall.resumed(this)
    screen()
  }

  // The page never sees visibilitychange (KeepVisible): it hears the screen here (`window.legatoScreen(on, processSeconds)`,
  // shared/screen.ts: Sync Mode and our extras that rest while the screen is off). The process's age, for the log: a young
  // one on the way back means Android had ended the app.
  private fun screen() {
    val processSeconds = (android.os.SystemClock.elapsedRealtime() - android.os.Process.getStartElapsedRealtime()) / 1000
    web?.evaluateJavascript("window.legatoScreen && window.legatoScreen($onScreen, $processSeconds)", null)
  }

  // wry pauses no WebView here (wryWebView): the music goes on behind other apps. A wry whose field wasn't found pauses
  // it, media with it: undone at once.
  override fun onPause() {
    super.onPause()
    onScreen = false
    leftAt = android.os.SystemClock.elapsedRealtime()
    if (wryWebView == null) web?.onResume()
    screen()
  }

  // Handled here (the manifest's configChanges), so the page and the song stay. Chromium reads the system's text size only
  // as a WebView is made: given to it again. The status bar's icons and the window's colour behind both bars follow light or
  // dark (its theme is read once, as the activity is made), the shortcuts the language.
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    web?.settings?.textZoom = (newConfig.fontScale * 100).roundToInt()
    enableEdgeToEdge()
    val themed = ContextThemeWrapper(createConfigurationContext(newConfig), R.style.Theme_legato).obtainStyledAttributes(intArrayOf(android.R.attr.windowBackground))
    window.setBackgroundDrawable(themed.getDrawable(0))
    themed.recycle()
    Links.shortcuts(this)
  }

  // Back: the app's own first (`window.legatoBack`, ui/src/app/androidBack.ts: a menu, a dialog, a full screen, Now
  // Playing, then the page before), then the page's history, then onBackPressed (wry's own way, its field emptied).
  private inner class PageBack : OnBackPressedCallback(true) {
    override fun handleOnBackPressed() {
      val view = web ?: return behind()
      view.evaluateJavascript("(window.legatoBack ? window.legatoBack() : false)") { taken ->
        if (taken == "true") return@evaluateJavascript
        if (view.canGoBack()) view.goBack() else behind()
      }
    }

    @Suppress("DEPRECATION")
    private fun behind() {
      isEnabled = false
      onBackPressed()
      isEnabled = true
    }
  }

  // Back at the root would close the app and the music (from Android 12 on, unless it was opened from the home screen):
  // it goes behind the other apps instead, as Home does. Callbacks still on go first (super): Tauri's AppPlugin, added
  // after PageBack so asked before it, calls this straight, as Android 15 and older's Back key does (review 2026-11-06:
  // PageBack was never reached).
  @Suppress("DEPRECATION")
  override fun onBackPressed() {
    if (isTaskRoot && !onBackPressedDispatcher.hasEnabledCallbacks()) moveTaskToBack(true) else super.onBackPressed()
  }

  override fun onDestroy() {
    multicast?.release()
    MediaState.pageGone()
    // wry's destroy hook names its WebView by that field.
    web?.let { wryWebView?.set(this, it) }
    super.onDestroy()
  }

  companion object {
    // Read by PlaybackService.
    @Volatile var onScreen = false
    // When it left the screen (elapsedRealtime ms): the service lingers a while after (your devices' sync).
    @Volatile var leftAt = 0L
    private var exitKept = false
    // The activity there is now: the update's service only knows the application, which can't ask for a permission.
    private var shown = WeakReference<MainActivity>(null)

    // Android 13 on shows notifications only once allowed (a playing song's are exempt). From any thread.
    fun askNotifications() {
      val activity = shown.get() ?: return
      if (Build.VERSION.SDK_INT < 33 || activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
      activity.runOnUiThread { if (!activity.isDestroyed) activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 41) }
    }

    private var pageGoneAt = 0L
    // A literal: the compile SDK's Manifest.permission may not have it yet.
    private const val LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK"
    private val APP = setOf("http://tauri.localhost", "https://tauri.localhost")
    private val YOUTUBE = setOf("https://www.youtube.com", "https://www.youtube-nocookie.com", "https://m.youtube.com", "https://music.youtube.com")
    private const val VISIBLE = """(() => {
  const say = (k, v) => { try { Object.defineProperty(Document.prototype, k, { configurable: true, get: () => v }) } catch (e) {} }
  say('hidden', false); say('visibilityState', 'visible'); say('webkitHidden', false); say('webkitVisibilityState', 'visible')
  for (const t of ['visibilitychange', 'webkitvisibilitychange']) window.addEventListener(t, (e) => e.stopImmediatePropagation(), true)
})()"""
  }
}

// Home, another app or the screen off: Android tells the views their window is gone, and Chromium then pauses the page's
// videos, the music with them. Below this frame the window always stays shown; a real detach still reaches the WebView.
private class KeepVisible(context: Context) : FrameLayout(context) {
  override fun dispatchWindowVisibilityChanged(visibility: Int) = super.dispatchWindowVisibilityChanged(View.VISIBLE)
}

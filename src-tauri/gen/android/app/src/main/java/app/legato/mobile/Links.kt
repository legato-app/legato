package app.legato.mobile

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import android.util.Base64
import androidx.core.content.FileProvider
import androidx.webkit.JavaScriptReplyProxy
import java.io.File
import java.util.UUID

// Links between Legato and the other apps. In: a legato:// link opened, a text shared (a song's link from YouTube or a browser). Only
// text, never a file or an address to open here. The page reads it as it reads a pasted link and asks the user before
// anything is added or played (ui/src/features/share/phoneLinks.ts). Out: Android's share sheet. And the app icon's long
// press, which comes in the same way.
object Links {
  // The page's side, once it has asked ("ready"); what came before it waits, the newest only.
  private var page: JavaScriptReplyProxy? = null
  private var waiting: String? = null

  // As long as the desktop's (protocol.rs).
  private const val MAX = 30_000

  // The icon's shortcuts: the place asked for, and this install's key.
  private const val GO = "app.legato.mobile.GO"
  private const val PLACE = "place"
  private const val KEY = "key"

  // An intent from outside: anything may be in it.
  fun take(context: Context, intent: Intent) {
    val message = try {
      if (intent.action == GO) shortcut(intent.getStringExtra(PLACE), intent.getStringExtra(KEY), key(context))
      else message(intent.action, intent.dataString, intent.getCharSequenceExtra(Intent.EXTRA_TEXT))
    } catch (e: Exception) {
      null
    }
    if (message != null) give(message)
  }

  // To the page, or kept until it asks.
  fun give(message: String) {
    val reply = page
    if (reply == null) waiting = message else reply.postMessage(message)
  }

  // "link:<legato://…>" or "text:<what was shared>"; null: nothing for the page.
  fun message(action: String?, data: String?, text: CharSequence?): String? = when (action) {
    Intent.ACTION_VIEW -> data?.takeIf { it.startsWith("legato://", ignoreCase = true) && it.length <= MAX && it.none(Char::isISOControl) }?.let { "link:$it" }
    Intent.ACTION_SEND -> text?.toString()?.takeIf { it.isNotBlank() && it.length <= MAX }?.let { "text:$it" }
    else -> null
  }

  // "go:<place>"; null without this install's key: any app can start the activity, only our shortcuts play without asking.
  fun shortcut(place: String?, key: String?, own: String): String? = if (key == own && place != null) "go:$place" else null

  private fun key(context: Context): String {
    val kept = context.getSharedPreferences("links", Context.MODE_PRIVATE)
    return kept.getString(KEY, null) ?: UUID.randomUUID().toString().also { kept.edit().putString(KEY, it).apply() }
  }

  /** Legato opened on a place of the icon's shortcuts ("resume" plays the last song from where it stopped). */
  fun place(context: Context, place: String): Intent =
    Intent(context, MainActivity::class.java).setAction(GO).putExtra(PLACE, place).putExtra(KEY, key(context))

  // Written at each start, in the phone's language. Not an XML file: it would name one package, and the trial has its own.
  fun shortcuts(context: Context) {
    val places = listOf(
      Triple("resume", R.string.shortcut_resume, R.drawable.shortcut_resume),
      Triple("search", R.string.shortcut_search, R.drawable.shortcut_search),
      Triple("library", R.string.shortcut_library, R.drawable.shortcut_library),
    )
    try {
      context.getSystemService(ShortcutManager::class.java).dynamicShortcuts = places.mapIndexed { rank, (place, label, icon) ->
        ShortcutInfo.Builder(context, place)
          .setShortLabel(context.getString(label))
          .setIcon(Icon.createWithResource(context, icon))
          .setRank(rank)
          .setIntent(place(context, place))
          .build()
      }
    } catch (e: Exception) {
      // No launcher that takes them, or Android's limit reached: the app opens as before.
    }
  }

  // The page's words (ui/src/shared/phoneShare.ts): "ready", or something the user shares out of Legato.
  fun fromPage(context: Context, message: String, reply: JavaScriptReplyProxy) {
    when {
      message == "ready" -> ready(reply)
      message.startsWith("share:") -> share(context, Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, message.substring(6)))
      message.startsWith("picture:") -> {
        // In the cache, which file_paths.xml shares.
        val file = pictureIn(pictures(context))
        try {
          file.parentFile?.mkdirs()
          file.writeBytes(Base64.decode(message.substring(8), Base64.DEFAULT))
          val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
          share(context, Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        } catch (e: Exception) {
          // The phone's storage is full, most likely: no half a picture left, and the page says it.
          file.delete()
          reply.postMessage("picture failed")
        }
      }
    }
  }

  fun ready(reply: JavaScriptReplyProxy) {
    page = reply
    waiting?.let { reply.postMessage(it) }
    waiting = null
  }

  private fun pictures(context: Context) = File(context.cacheDir, "shared")

  // An address of its own each time: an app given one picture never reads the next.
  fun pictureIn(folder: File) = File(folder, "${UUID.randomUUID()}/legato.png")

  // At each start: the pictures shared more than a day ago. A newer one may be waiting in the app it was given to, while
  // Android builds this activity again.
  fun forgetPictures(context: Context) = forgetPictures(pictures(context), System.currentTimeMillis())

  fun forgetPictures(folder: File, now: Long) {
    folder.listFiles()?.filter { it.lastModified() < now - 24 * 60 * 60 * 1000L }?.forEach { it.deleteRecursively() }
  }

  // Android's share sheet, without Legato in it: it takes shared texts too.
  private fun share(context: Context, send: Intent) =
    context.startActivity(Intent.createChooser(send, null).putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(context, MainActivity::class.java))))

  // A new WebView: its page asks again.
  fun newPage() {
    page = null
  }
}

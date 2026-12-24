package app.legato.mobile

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.util.Base64
import androidx.core.content.FileProvider
import androidx.webkit.JavaScriptReplyProxy
import java.io.File

// Links between Legato and the other apps. In: a legato:// link opened, a text shared (a song's link from YouTube or a browser). Only
// text, never a file or an address to open here. The page reads it as it reads a pasted link and asks the user before
// anything is added or played (ui/src/features/share/phoneLinks.ts). Out: Android's share sheet.
object Links {
  // The page's side, once it has asked ("ready"); what came before it waits, the newest only.
  private var page: JavaScriptReplyProxy? = null
  private var waiting: String? = null

  // As long as the desktop's (protocol.rs).
  private const val MAX = 30_000

  // An intent from outside: anything may be in it.
  fun take(intent: Intent) {
    val message = try {
      message(intent.action, intent.dataString, intent.getCharSequenceExtra(Intent.EXTRA_TEXT))
    } catch (e: Exception) {
      null
    }
    if (message == null) return
    val reply = page
    if (reply == null) waiting = message else reply.postMessage(message)
  }

  // "link:<legato://…>" or "text:<what was shared>"; null: nothing for the page.
  fun message(action: String?, data: String?, text: CharSequence?): String? = when (action) {
    Intent.ACTION_VIEW -> data?.takeIf { it.startsWith("legato://", ignoreCase = true) && it.length <= MAX && it.none(Char::isISOControl) }?.let { "link:$it" }
    Intent.ACTION_SEND -> text?.toString()?.takeIf { it.isNotBlank() && it.length <= MAX }?.let { "text:$it" }
    else -> null
  }

  // The page's words (ui/src/shared/phoneShare.ts): "ready", or something the user shares out of Legato.
  fun fromPage(context: Context, message: String, reply: JavaScriptReplyProxy) {
    when {
      message == "ready" -> {
        page = reply
        waiting?.let { reply.postMessage(it) }
        waiting = null
      }
      message.startsWith("share:") -> share(context, Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, message.substring(6)))
      message.startsWith("picture:") -> {
        // In the cache, which file_paths.xml shares; the next one takes its place.
        val file = File(context.cacheDir, "shared/legato.png")
        file.parentFile?.mkdirs()
        file.writeBytes(Base64.decode(message.substring(8), Base64.DEFAULT))
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        share(context, Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
      }
    }
  }

  // Android's share sheet, without Legato in it: it takes shared texts too.
  private fun share(context: Context, send: Intent) =
    context.startActivity(Intent.createChooser(send, null).putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(context, MainActivity::class.java))))

  // A new WebView: its page asks again.
  fun newPage() {
    page = null
  }
}

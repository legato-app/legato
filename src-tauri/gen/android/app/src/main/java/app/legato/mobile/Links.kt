package app.legato.mobile

import android.content.Intent
import androidx.webkit.JavaScriptReplyProxy

// What other apps hand to Legato: a legato:// link opened, a text shared (a song's link from YouTube or a browser). Only
// text, never a file or an address to open here. The page reads it as it reads a pasted link and asks the user before
// anything is added or played (ui/src/features/share/phoneLinks.ts).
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

  fun fromPage(message: String, reply: JavaScriptReplyProxy) {
    if (message != "ready") return
    page = reply
    waiting?.let { reply.postMessage(it) }
    waiting = null
  }

  // A new WebView: its page asks again.
  fun newPage() {
    page = null
  }
}

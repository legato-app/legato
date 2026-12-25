package app.legato.mobile

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.ByteArrayOutputStream
import java.io.File

// The last song the page named, kept on this phone only: what the widgets show once Legato is closed or Android ended it,
// with a Play that brings it back (its place is the page's own saved session). Nothing is kept without a widget on a screen.
object LastSong {
  private fun kept(context: Context) = context.getSharedPreferences("last-song", Context.MODE_PRIVATE)
  private fun picture(context: Context) = File(context.filesDir, "last-song.jpg")

  fun title(context: Context): String? = kept(context).getString("title", null)
  fun artist(context: Context): String = kept(context).getString("artist", null) ?: ""
  fun cover(context: Context): Bitmap? = BitmapFactory.decodeFile(picture(context).path)

  /** Another song: the last one's cover goes until its own comes. */
  fun keep(context: Context, title: String, artist: String?) {
    if (!Widgets.placed(context)) return forget(context)
    kept(context).edit().putString("title", title).putString("artist", artist).apply()
    picture(context).delete()
  }

  /** Its cover, as the page sent it; the `big` one (the disc's) takes the place of the small one, never the reverse. */
  fun keepCover(context: Context, data: ByteArray, big: Boolean) {
    val file = picture(context)
    if (data.isEmpty() || title(context) == null || (!big && file.exists())) return
    try {
      file.writeBytes(data)
    } catch (e: Exception) {
      // The phone's storage is full, most likely: a widget without its cover.
      file.delete()
    }
  }

  /** A widget is placed: the song loaded now, which was not kept for want of one. */
  fun start(context: Context) {
    keep(context, MediaState.title ?: return, MediaState.artist)
    val cover = MediaState.big ?: MediaState.cover ?: return
    keepCover(context, ByteArrayOutputStream().also { cover.compress(Bitmap.CompressFormat.JPEG, 90, it) }.toByteArray(), true)
  }

  /** The last widget is gone. */
  fun forget(context: Context) {
    if (title(context) == null) return
    kept(context).edit().clear().apply()
    picture(context).delete()
  }
}

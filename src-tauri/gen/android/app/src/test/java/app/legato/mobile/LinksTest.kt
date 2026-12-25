package app.legato.mobile

import androidx.webkit.JavaScriptReplyProxy
import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LinksTest {
  private val view = "android.intent.action.VIEW"
  private val send = "android.intent.action.SEND"

  @Test
  fun aLegatoLinkAndASharedTextReachThePage() {
    assertEquals("link:legato://playlist/ABC", Links.message(view, "legato://playlist/ABC", null))
    assertEquals("text:A song\nhttps://youtu.be/x", Links.message(send, null, "A song\nhttps://youtu.be/x"))
  }

  @Test
  fun nothingElseDoes() {
    for (address in listOf("file:///data/data/app.legato.mobile/x", "content://x/y", "https://youtu.be/x", "legato://playlist/a\nb", "legato://" + "a".repeat(30_000), null)) assertNull(Links.message(view, address, null))
    assertNull(Links.message(send, "legato://playlist/ABC", null))
    assertNull(Links.message(send, null, " "))
    assertNull(Links.message(send, null, "a".repeat(30_001)))
    assertNull(Links.message("android.intent.action.MAIN", "legato://playlist/ABC", "https://youtu.be/x"))
    assertNull(Links.message(null, null, null))
  }

  @Test
  fun eachSharedPictureHasAnAddressOfItsOwn() {
    val folder = File("shared")
    assertNotEquals(Links.pictureIn(folder), Links.pictureIn(folder))
    assertEquals("legato.png", Links.pictureIn(folder).name)
  }

  @Test
  fun aSharedPictureStaysADay() {
    val folder = Files.createTempDirectory("shared").toFile()
    val picture = Links.pictureIn(folder)
    picture.parentFile!!.mkdirs()
    picture.writeText("a picture")
    val shared = picture.parentFile!!.lastModified()
    Links.forgetPictures(folder, shared + 60_000)
    assertTrue(picture.exists())
    Links.forgetPictures(folder, shared + 25 * 60 * 60 * 1000L)
    assertFalse(picture.parentFile!!.exists())
    folder.delete()
  }

  private class Page : JavaScriptReplyProxy() {
    val heard = ArrayList<String>()
    override fun postMessage(message: String) { heard.add(message) }
    override fun postMessage(message: ByteArray) {}
  }

  @Test
  fun aLinkThatComesBetweenTwoPagesWaitsForTheNewOne() {
    val old = Page()
    Links.ready(old)
    Links.give("text:first")
    Links.newPage()
    Links.give("text:second")
    val new = Page()
    Links.ready(new)
    Links.newPage()
    Links.ready(new)
    assertEquals(listOf("text:first"), old.heard)
    assertEquals(listOf("text:second"), new.heard)
  }

  @Test
  fun aShortcutNeedsThisInstallsKey() {
    assertEquals("go:resume", Links.shortcut("resume", "own", "own"))
    assertNull(Links.shortcut("resume", "other", "own"))
    assertNull(Links.shortcut("resume", null, "own"))
    assertNull(Links.shortcut(null, "own", "own"))
  }
}

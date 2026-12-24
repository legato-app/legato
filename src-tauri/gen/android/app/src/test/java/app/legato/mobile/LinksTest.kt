package app.legato.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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
  fun aShortcutNeedsThisInstallsKey() {
    assertEquals("go:resume", Links.shortcut("resume", "own", "own"))
    assertNull(Links.shortcut("resume", "other", "own"))
    assertNull(Links.shortcut("resume", null, "own"))
    assertNull(Links.shortcut(null, "own", "own"))
  }
}

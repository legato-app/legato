package app.legato.mobile

import org.junit.Assert.assertEquals
import org.junit.Test

class MediaStateTest {
  @Test
  fun aSongThatWaitsForACallSaysSoInTheArtistsPlaceAndKeepsItsArtist() {
    MediaState.artist = "Glass Harbour"
    MediaState.waiting = "Plays after the call"
    assertEquals("Plays after the call", MediaState.line)
    assertEquals("Glass Harbour", MediaState.artist)
    MediaState.waiting = null
    assertEquals("Glass Harbour", MediaState.line)
    MediaState.artist = null
    assertEquals("", MediaState.line)
  }
}

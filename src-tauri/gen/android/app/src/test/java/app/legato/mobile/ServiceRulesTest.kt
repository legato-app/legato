package app.legato.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ServiceRulesTest {
  private val stopped = 5_000_000L
  private val minute = 60_000L

  @Test
  fun aPauseACallOrASilenceBetweenTwoSongsKeepsTheService() {
    for (after in longArrayOf(0, minute, 9 * minute)) assertFalse(ServiceRules.idle(false, false, stopped, stopped + after))
    assertTrue(ServiceRules.idle(false, false, stopped, stopped + 10 * minute))
  }

  @Test
  fun neverIdleOnScreenOrPlaying_idleAtOnceWhenNothingEverPlayed() {
    assertFalse(ServiceRules.idle(true, false, stopped, stopped + 60 * minute))
    assertFalse(ServiceRules.idle(false, true, stopped, stopped + 60 * minute))
    assertTrue(ServiceRules.idle(false, false, 0L, stopped))
  }

  @Test
  fun thePhoneStaysAwakeForTheSongOnItsWayNotForAPause() {
    assertTrue(ServiceRules.keepsAwake(true, true, stopped, stopped))
    assertTrue(ServiceRules.keepsAwake(false, true, stopped, stopped + 9 * minute))
    assertFalse(ServiceRules.keepsAwake(false, true, stopped, stopped + 10 * minute))
    assertFalse(ServiceRules.keepsAwake(false, false, stopped, stopped))
  }

  @Test
  fun androidsSoundIsAskedForAsASongStartsNotAgainWhileItPlays() {
    assertTrue(ServiceRules.asksSound("play", ""))
    // Back from a pause of Android's (a call), or the next song found.
    assertTrue(ServiceRules.asksSound("play", "keep"))
    // Another player just took it: the page hasn't paused yet.
    assertFalse(ServiceRules.asksSound("play", "play"))
    assertFalse(ServiceRules.asksSound("keep", "play"))
    assertFalse(ServiceRules.asksSound("", "play"))
  }

  @Test
  fun aWidgetsButtonWithNoAppBehindItStartsNothing() {
    assertTrue(ServiceRules.unanswered("play", false, false, false))
    assertFalse(ServiceRules.unanswered("play", false, true, false))
    assertFalse(ServiceRules.unanswered("play", false, false, true))
    // The app itself starts the service, before its page has spoken.
    assertFalse(ServiceRules.unanswered(null, false, false, false))
  }

  @Test
  fun startedAgainByAndroidOnlyTheWidgetsAreRedrawn() {
    assertTrue(ServiceRules.unanswered(null, true, false, false))
    // The user is already back in the app.
    assertFalse(ServiceRules.unanswered(null, true, true, false))
    assertFalse(ServiceRules.unanswered(null, true, false, true))
    assertFalse(ServiceRules.opens(null))
    // Nor is the sound taken from what plays now.
    assertFalse(ServiceRules.asksSound("", ""))
  }

  @Test
  fun aTapThatAsksForMusicOpensLegatoWhenItWasEnded() {
    for (action in listOf("play", "next", "previous", "play:3")) assertTrue(ServiceRules.opens(action))
    // The song shown as playing was silent already.
    assertFalse(ServiceRules.opens("pause"))
  }

  @Test
  fun aWidgetSaysPauseOnlyWithLegatoThereToPlay() {
    assertEquals("pause", ServiceRules.playButton(true, true, true))
    assertEquals("play", ServiceRules.playButton(true, false, true))
    // The service went after a long pause, or Android ended everything: the last word heard was "playing".
    assertEquals("play", ServiceRules.playButton(false, true, true))
    assertNull(ServiceRules.playButton(false, true, false))
  }

  @Test
  fun musicCountsFromItsLastMomentOrFromTheAsk() {
    assertEquals(9L, ServiceRules.lastMusic(1L, 9L, true, false, true, false))
    assertEquals(9L, ServiceRules.lastMusic(1L, 9L, false, false, false, true))
    // Still waiting, or still paused: the time goes on.
    assertEquals(1L, ServiceRules.lastMusic(1L, 9L, false, false, true, true))
    assertEquals(1L, ServiceRules.lastMusic(1L, 9L, false, false, false, false))
  }
}

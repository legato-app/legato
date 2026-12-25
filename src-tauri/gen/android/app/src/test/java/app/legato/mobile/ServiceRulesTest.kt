package app.legato.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
    assertTrue(ServiceRules.unanswered("play", false, false))
    assertFalse(ServiceRules.unanswered("play", true, false))
    assertFalse(ServiceRules.unanswered("play", false, true))
    // The app itself starts the service, before its page has spoken.
    assertFalse(ServiceRules.unanswered(null, false, false))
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

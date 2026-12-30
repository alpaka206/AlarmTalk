package com.alarmtalk.app.ads

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 목록 끝 배너는 자리마다 한 장을 들고 있다가 다시 붙인다(스펙 ad-rewards §2-1) — 탭을 옮기거나 스크롤로 항목이 사라질
 * 때마다 새로 만들면 처음부터 다시 받아 늦게 뜬다. iOS `BannerSlotHolderTests` 와 같은 표.
 */
class BannerSlotHolderTest {
    private class FakeBanner(val slot: BannerSlot, val widthDp: Int, val owner: Any) {
        var destroyed = false
    }

    private val created = mutableListOf<FakeBanner>()
    private val holder = BannerSlotHolder(
        create = { slot, width, owner -> FakeBanner(slot, width, owner).also { created += it } },
        destroy = { it.destroyed = true },
    )
    private val screen = Any()

    @Test
    fun `같은 자리는 다시 꺼내도 같은 배너다`() {
        val first = holder.obtain(BannerSlot.Alarms, 360, screen)
        val again = holder.obtain(BannerSlot.Alarms, 360, screen)
        assertSame(first, again)
        assertEquals(1, created.size)
        assertFalse(first.destroyed)
    }

    @Test
    fun `자리마다 따로 들고 있다`() {
        val alarms = holder.obtain(BannerSlot.Alarms, 360, screen)
        val voices = holder.obtain(BannerSlot.Voices, 360, screen)
        assertNotSame(alarms, voices)
        assertSame(alarms, holder.obtain(BannerSlot.Alarms, 360, screen))
    }

    @Test
    fun `자리가 넓어지면 그대로 쓰고 좁아질 때만 새로 만든다`() {
        val first = holder.obtain(BannerSlot.Alarms, 360, screen)
        assertSame(first, holder.obtain(BannerSlot.Alarms, 400, screen))
        assertEquals(360, holder.widthOf(BannerSlot.Alarms))

        val narrower = holder.obtain(BannerSlot.Alarms, 340, screen)
        assertNotSame(first, narrower)
        assertTrue(first.destroyed)
        assertEquals(340, holder.widthOf(BannerSlot.Alarms))
    }

    @Test
    fun `다른 화면이 꺼내면 옛 화면의 배너를 없애고 새로 만든다`() {
        val old = holder.obtain(BannerSlot.Alarms, 360, screen)
        val recreated = Any()
        val fresh = holder.obtain(BannerSlot.Alarms, 360, recreated)
        assertNotSame(old, fresh)
        assertTrue(old.destroyed)
        assertSame(recreated, fresh.owner)
    }

    @Test
    fun `미리 받기는 이미 있는 배너를 갈아 치우지 않는다`() {
        val shown = holder.obtain(BannerSlot.Alarms, 372, screen)
        holder.prefetch(BannerSlot.Alarms, 370, screen)
        assertSame(shown, holder.obtain(BannerSlot.Alarms, 372, screen))
        assertFalse(shown.destroyed)
        assertEquals(1, created.size)
    }

    @Test
    fun `미리 받은 배너를 목록이 그대로 쓴다`() {
        holder.prefetch(BannerSlot.Voices, 370, screen)
        val listed = holder.obtain(BannerSlot.Voices, 372, screen)
        assertEquals(1, created.size)
        assertSame(created.single(), listed)
    }

    @Test
    fun `전부 놓으면 모두 없애고 다음에 새로 만든다`() {
        val alarms = holder.obtain(BannerSlot.Alarms, 360, screen)
        val voices = holder.obtain(BannerSlot.Voices, 360, screen)
        assertTrue(holder.release())
        assertTrue(alarms.destroyed)
        assertTrue(voices.destroyed)
        assertNull(holder.widthOf(BannerSlot.Alarms))
        assertFalse(holder.release())

        val next = holder.obtain(BannerSlot.Alarms, 360, screen)
        assertNotSame(alarms, next)
    }

    @Test
    fun `한 화면을 놓으면 그 화면의 배너만 없앤다`() {
        val other = Any()
        val mine = holder.obtain(BannerSlot.Alarms, 360, screen)
        val theirs = holder.obtain(BannerSlot.Voices, 360, other)
        assertTrue(holder.release(screen))
        assertTrue(mine.destroyed)
        assertFalse(theirs.destroyed)
        assertSame(theirs, holder.obtain(BannerSlot.Voices, 360, other))
    }
}

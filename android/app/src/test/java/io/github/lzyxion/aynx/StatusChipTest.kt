package io.github.lzyxion.aynx

import io.github.lzyxion.aynx.StatusChip.Kind
import io.github.lzyxion.aynx.StatusChip.Pick
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class StatusChipTest {
    @Test
    fun noneWhenAllZero() {
        assertNull(StatusChip.pick(0, 0, 0))
    }

    @Test
    fun waitingFirst() {
        assertEquals(Pick(Kind.WAITING, 1), StatusChip.pick(2, 1, 3))
        assertEquals(Pick(Kind.WAITING, 4), StatusChip.pick(0, 4, 0))
    }

    @Test
    fun finishedBeforeRunning() {
        assertEquals(Pick(Kind.FINISHED, 3), StatusChip.pick(2, 0, 3))
        assertEquals(Pick(Kind.FINISHED, 1), StatusChip.pick(0, 0, 1))
    }

    @Test
    fun runningLast() {
        assertEquals(Pick(Kind.RUNNING, 2), StatusChip.pick(2, 0, 0))
    }
}

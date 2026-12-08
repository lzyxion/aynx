package io.github.lzyxion.aynx

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SaveBookTest {
    @Test
    fun happyPath() {
        val b = SaveBook()
        assertEquals(SaveBook.Begin.OK, b.begin(1, 10))
        assertEquals(SaveBook.Chunk.OK, b.chunk(1, 4))
        assertEquals(SaveBook.Chunk.OK, b.chunk(1, 6))
        assertEquals(SaveBook.End.OK, b.end(1))
        assertTrue(b.active.isEmpty())
    }

    @Test
    fun limits() {
        val b = SaveBook()
        repeat(Bridge.MAX_SAVES) { assertEquals(SaveBook.Begin.OK, b.begin(it.toLong(), 1)) }
        assertEquals(SaveBook.Begin.BUSY, b.begin(99, 1))
        assertEquals(SaveBook.Begin.DUPLICATE, b.begin(0, 1))
        assertTrue(b.abort(0))
        assertFalse(b.abort(0))
        assertEquals(SaveBook.Begin.OK, b.begin(99, 1))
        assertEquals(SaveBook.Begin.TOO_BIG, SaveBook().begin(1, Bridge.MAX_FILE + 1))
    }

    @Test
    fun overflowAndMismatch() {
        val b = SaveBook()
        b.begin(1, 5)
        assertEquals(SaveBook.Chunk.OVERFLOW, b.chunk(1, 6))
        assertEquals(SaveBook.Chunk.UNKNOWN, b.chunk(1, 1))
        assertEquals(SaveBook.End.UNKNOWN, b.end(1))

        b.begin(2, 5)
        b.chunk(2, 3)
        assertEquals(SaveBook.End.SIZE_MISMATCH, b.end(2))
        assertEquals(SaveBook.Chunk.UNKNOWN, b.chunk(42, 1))
    }
}

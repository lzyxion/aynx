package io.github.lzyxion.aynx

/**
 * 진행 중인 내려받기의 장부(상한 셈만). 실제 쓰기는 [Downloads] 가 한다.
 * 선언한 크기를 넘는 조각이 오거나 끝에서 크기가 다르면 실패다.
 */
class SaveBook(
    private val maxSaves: Int = Bridge.MAX_SAVES,
    private val maxFile: Long = Bridge.MAX_FILE,
) {
    enum class Begin { OK, BUSY, TOO_BIG, DUPLICATE }
    enum class Chunk { OK, UNKNOWN, OVERFLOW }
    enum class End { OK, UNKNOWN, SIZE_MISMATCH }

    private class Entry(val size: Long) {
        var written = 0L
    }

    private val entries = HashMap<Long, Entry>()

    val active: Set<Long> get() = entries.keys.toSet()

    fun begin(id: Long, size: Long): Begin = when {
        entries.containsKey(id) -> Begin.DUPLICATE
        size < 0 || size > maxFile -> Begin.TOO_BIG
        entries.size >= maxSaves -> Begin.BUSY
        else -> {
            entries[id] = Entry(size)
            Begin.OK
        }
    }

    /** 넘치면 장부에서 지운다. */
    fun chunk(id: Long, bytes: Int): Chunk {
        val e = entries[id] ?: return Chunk.UNKNOWN
        if (e.written + bytes > e.size) {
            entries.remove(id)
            return Chunk.OVERFLOW
        }
        e.written += bytes
        return Chunk.OK
    }

    fun end(id: Long): End {
        val e = entries.remove(id) ?: return End.UNKNOWN
        return if (e.written == e.size) End.OK else End.SIZE_MISMATCH
    }

    fun abort(id: Long): Boolean = entries.remove(id) != null

    fun clear() = entries.clear()
}

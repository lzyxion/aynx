package io.github.lzyxion.aynx

import android.content.ContentResolver
import android.content.ContentValues
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import java.io.OutputStream
import java.util.concurrent.Executors

/**
 * 다리의 `save-*` 를 MediaStore Downloads 에 쓴다(권한 불필요 · API 29+).
 * 장부([SaveBook])는 주 스레드에서만, 파일 쓰기는 한 줄짜리 실행기에서만 만진다. 그래서 같은 id 의 일은 순서대로 돈다.
 * 답은 끝(`save-end`)에서 한 번만 낸다. 그 앞의 쓰기 실패는 표시만 해 두고 끝에서 실패로 답한다.
 */
class Downloads(
    private val resolver: ContentResolver,
    private val onDone: (id: Long, ok: Boolean) -> Unit,
) {
    private class Pending(val uri: Uri?, val out: OutputStream?) {
        var failed = uri == null || out == null
    }

    private val book = SaveBook()
    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val pending = HashMap<Long, Pending>() // io 스레드 전용

    fun begin(msg: Bridge.In.SaveBegin) {
        when (book.begin(msg.id, msg.size)) {
            SaveBook.Begin.OK -> io.execute { pending[msg.id] = open(msg) }
            SaveBook.Begin.DUPLICATE -> Unit
            else -> onDone(msg.id, false)
        }
    }

    fun chunk(msg: Bridge.In.SaveChunk) {
        when (book.chunk(msg.id, msg.data.size)) {
            SaveBook.Chunk.OK -> io.execute {
                val p = pending[msg.id] ?: return@execute
                if (p.failed) return@execute
                try {
                    p.out!!.write(msg.data)
                } catch (_: Exception) {
                    p.failed = true
                }
            }
            SaveBook.Chunk.OVERFLOW -> {
                io.execute { discard(msg.id) }
                onDone(msg.id, false)
            }
            SaveBook.Chunk.UNKNOWN -> Unit
        }
    }

    fun end(id: Long) {
        when (book.end(id)) {
            SaveBook.End.OK -> io.execute {
                val ok = finish(id)
                main.post { onDone(id, ok) }
            }
            SaveBook.End.SIZE_MISMATCH -> {
                io.execute { discard(id) }
                onDone(id, false)
            }
            SaveBook.End.UNKNOWN -> Unit
        }
    }

    fun abort(id: Long) {
        if (book.abort(id)) io.execute { discard(id) }
    }

    /** 페이지가 바뀌면 답할 곳이 없으니 진행 중인 것을 모두 지운다. */
    fun abortAll() {
        val ids = book.active
        book.clear()
        io.execute { ids.forEach(::discard) }
    }

    fun shutdown() {
        abortAll()
        io.shutdown()
    }

    private fun open(msg: Bridge.In.SaveBegin): Pending {
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, msg.name)
            put(MediaStore.Downloads.MIME_TYPE, msg.mime)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = try {
            resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
        } catch (_: Exception) {
            null
        } ?: return Pending(null, null)
        val out = try {
            resolver.openOutputStream(uri)
        } catch (_: Exception) {
            null
        }
        if (out == null) delete(uri)
        return Pending(uri, out)
    }

    private fun finish(id: Long): Boolean {
        val p = pending.remove(id) ?: return false
        if (!p.failed) {
            try {
                p.out!!.close()
                val done = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
                resolver.update(p.uri!!, done, null, null)
                return true
            } catch (_: Exception) {
                // 아래에서 지운다
            }
        }
        close(p)
        p.uri?.let(::delete)
        return false
    }

    private fun discard(id: Long) {
        val p = pending.remove(id) ?: return
        close(p)
        p.uri?.let(::delete)
    }

    private fun close(p: Pending) {
        try {
            p.out?.close()
        } catch (_: Exception) {
        }
    }

    private fun delete(uri: Uri) {
        try {
            resolver.delete(uri, null, null)
        } catch (_: Exception) {
        }
    }
}

package io.github.lzyxion.aynx

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.system.Os
import android.webkit.MimeTypeMap
import android.widget.Toast
import androidx.core.content.IntentCompat
import java.io.File
import java.io.RandomAccessFile
import java.util.concurrent.Executors

/**
 * 다른 앱이 [공유] 로 보낸 글 · 파일을 페이지가 가져갈 때까지 쥔다(다리의 `share-*` · 규격은 [Bridge] 머리말).
 *
 * - 대기는 한 번에 하나. 새 공유가 오면 앞의 것과 그 캐시를 버린다. 페이지가 바뀌어도(pageReset) 지우지 않는다.
 * - 메모리에만 둔다. 프로세스가 죽으면 잃고, 프로세스가 뜰 때 남은 캐시 폴더를 비운다.
 * - URI 권한은 오래 못 믿으니 받은 즉시 `cacheDir/share/<sid>/` 로 복사한다. 크기는 복사하며 센다(선언된 크기를 믿지 않는다).
 * - 상태는 주 스레드에서만, 파일 일은 한 줄짜리 실행기에서만 만진다. 그래서 읽기와 지우기가 순서대로 돈다.
 * - 글 · 이름 · 내용을 로그에 남기지 않는다.
 */
class ShareInbox private constructor(private val app: Context) {
    private class Stored(val name: String, val mime: String, val size: Long, val file: File)

    private class Entry(val sid: Long, val text: String?, val cut: Boolean, val dir: File, var skipped: Int) {
        @Volatile var cancelled = false
        var ready = false
        var files: List<Stored> = emptyList()

        fun head() = Bridge.ShareHead(sid, text, cut, files.map { Bridge.ShareFile(it.name, it.mime, it.size) }, skipped)
    }

    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val root = File(app.cacheDir, "share")
    private var nextSid = 0L
    private var current: Entry? = null
    private val waiters = ArrayList<(Bridge.ShareHead?) -> Unit>()

    /** 공유 하나가 다 준비되면 부른다(주 스레드). */
    var onReady: (() -> Unit)? = null

    init {
        io.execute { root.deleteRecursively() }
    }

    /** 준비가 끝난 대기 공유의 sid. 없거나 복사 중이면 `null`. */
    val readySid: Long? get() = current?.takeIf { it.ready }?.sid

    /** [intent] 가 공유면 받고 `true`. 주 스레드. */
    fun receive(intent: Intent?): Boolean {
        val action = intent?.action
        if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return false
        // 보낸 앱이 만든 extras 라 깨진 Parcel 일 수 있다.
        val text = try {
            Bridge.shareText(intent.getCharSequenceExtra(Intent.EXTRA_TEXT))
        } catch (_: RuntimeException) {
            null
        }
        val uris = try {
            if (action == Intent.ACTION_SEND) {
                listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            } else {
                IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty().filterNotNull()
            }
        } catch (_: RuntimeException) {
            emptyList()
        }
        val accepted = uris.filter { Bridge.shareUriAllowed(it.scheme, it.authority, app.packageName) }
        val tried = accepted.take(Bridge.MAX_SHARE_FILES)

        discard()
        if (text == null && tried.isEmpty()) {
            answer(null)
            toastNothing()
            return true
        }
        val sid = ++nextSid
        val entry = Entry(sid, text?.first, text?.second ?: false, File(root, sid.toString()), uris.size - tried.size)
        current = entry
        if (tried.isEmpty()) {
            finish(entry, emptyList(), 0)
            return true
        }
        io.execute {
            val stored = copyAll(entry, tried)
            main.post { finish(entry, stored, tried.size - stored.size) }
        }
        return true
    }

    /** 대기 공유의 머리. 복사 중이면 끝난 뒤 [reply]. */
    fun peek(reply: (Bridge.ShareHead?) -> Unit) {
        val e = current
        when {
            e == null -> reply(null)
            e.ready -> reply(e.head())
            else -> waiters += reply
        }
    }

    /** [sid] 공유의 [index] 번째 파일을 [at] 부터 한 조각. 끝이면 빈 배열, 실패면 `null`. */
    fun read(sid: Long, index: Int, at: Long, reply: (ByteArray?) -> Unit) {
        val e = current
        val f = e?.takeIf { it.sid == sid && it.ready }?.files?.getOrNull(index)
        if (f == null || at > f.size) return reply(null)
        io.execute {
            val data = try {
                RandomAccessFile(f.file, "r").use { raf ->
                    val n = minOf(Bridge.SHARE_CHUNK.toLong(), f.size - at).toInt()
                    val buf = ByteArray(n)
                    raf.seek(at)
                    raf.readFully(buf)
                    buf
                }
            } catch (_: Exception) {
                null
            }
            main.post { reply(data) }
        }
    }

    fun done(sid: Long) {
        if (current?.sid != sid) return
        discard()
        answer(null)
    }

    private fun discard() {
        val e = current ?: return
        current = null
        e.cancelled = true
        io.execute { e.dir.deleteRecursively() }
    }

    private fun answer(head: Bridge.ShareHead?) {
        val list = ArrayList(waiters)
        waiters.clear()
        list.forEach { it(head) }
    }

    private fun finish(entry: Entry, stored: List<Stored>, failed: Int) {
        if (current !== entry) return
        entry.files = stored
        entry.skipped += failed
        entry.ready = true
        if (entry.text == null && stored.isEmpty()) {
            discard()
            answer(null)
            toastNothing()
            return
        }
        answer(entry.head())
        onReady?.invoke()
    }

    private fun toastNothing() = Toast.makeText(app, R.string.share_nothing, Toast.LENGTH_SHORT).show()

    // ── io 스레드 ──

    private fun copyAll(entry: Entry, uris: List<Uri>): List<Stored> {
        if (!entry.dir.mkdirs() && !entry.dir.isDirectory) return emptyList()
        val own = ownRoots()
        val out = ArrayList<Stored>()
        val taken = HashSet<String>()
        for ((i, uri) in uris.withIndex()) {
            if (entry.cancelled) break
            val dest = File(entry.dir, i.toString())
            val size = copyOne(uri, dest, entry, own)
            if (size == null) {
                dest.delete()
                continue
            }
            val mime = Bridge.safeMime(safely { app.contentResolver.getType(uri) } ?: "")
            val name = Bridge.uniqueName(Bridge.shareFileName(withExtension(displayName(uri) ?: "", mime)), taken)
            taken += name.lowercase()
            out += Stored(name, mime, size, dest)
        }
        if (entry.cancelled) entry.dir.deleteRecursively()
        return out
    }

    /** 복사한 바이트 수. 상한을 넘거나 · 못 읽거나 · 이 앱의 데이터 폴더를 가리키면 `null`. */
    private fun copyOne(uri: Uri, dest: File, entry: Entry, own: List<String>): Long? {
        val afd = safely { app.contentResolver.openAssetFileDescriptor(uri, "r") } ?: return null
        return try {
            afd.use {
                // authority 를 속인 제공자가 Aynx 의 파일(쿠키 · 생체 인증 저장분)을 건네는 길을 실제 경로로 막는다.
                val path = safely { Os.readlink("/proc/self/fd/${afd.parcelFileDescriptor.fd}") } ?: return null
                if (Bridge.insideAny(path, own)) return null
                afd.createInputStream().use { input ->
                    dest.outputStream().use { output ->
                        val buf = ByteArray(64 * 1024)
                        var total = 0L
                        while (true) {
                            if (entry.cancelled) return null
                            val n = input.read(buf)
                            if (n < 0) break
                            total += n
                            if (total > Bridge.MAX_SHARE_FILE) return null
                            output.write(buf, 0, n)
                        }
                        total
                    }
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    // readlink 이 주는 꼴(`/data/data` · `/data/user/0`)이 기기마다 달라 둘 다 적는다.
    @SuppressLint("SdCardPath")
    private fun ownRoots(): List<String> {
        val pkg = app.packageName
        val dirs = listOfNotNull(
            app.applicationInfo.dataDir,
            app.applicationInfo.deviceProtectedDataDir,
            "/data/data/$pkg",
            "/data/user/0/$pkg",
            "/data/user_de/0/$pkg",
            app.getExternalFilesDir(null)?.parentFile?.path,
        )
        return dirs.flatMap { listOf(it, safely { File(it).canonicalPath } ?: it) }.distinct()
    }

    private fun displayName(uri: Uri): String? = safely {
        app.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            val col = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (col >= 0 && c.moveToFirst()) c.getString(col) else null
        }
    }

    /** 이름에 확장자가 없으면 MIME 으로 붙인다(사진 앱은 숫자 id 만 주기도 한다). */
    private fun withExtension(name: String, mime: String): String {
        if ('.' in name.trimEnd('.')) return name
        val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) ?: return name
        return "${name.ifBlank { "shared" }}.$ext"
    }

    private inline fun <T> safely(block: () -> T?): T? = try {
        block()
    } catch (_: Exception) {
        null
    }

    companion object {
        // applicationContext 만 쥔다.
        @SuppressLint("StaticFieldLeak")
        @Volatile private var instance: ShareInbox? = null

        /** 프로세스에 하나. Activity 가 다시 만들어져도 대기 공유는 남는다. */
        fun get(context: Context): ShareInbox =
            instance ?: synchronized(this) { instance ?: ShareInbox(context.applicationContext).also { instance = it } }
    }
}

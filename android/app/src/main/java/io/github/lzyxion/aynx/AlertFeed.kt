package io.github.lzyxion.aynx

import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

/**
 * 관문 알림 길(`GET /remote/alerts`)의 글 흐름을 줄 단위로 읽는다. Android 클래스에 기대지 않는다(단위 시험).
 * 규격의 기준은 노트의 알림 길 설계안 "규격" 절이고 관문(`remote/`) · 가짜 관문(`android/dev/stub-gateway.mjs`)과 함께 지킨다.
 *
 * - `event: hello` + `data: {"epoch":"…","last":n}` → [Event.Hello] (`last` = 관문이 지금까지 낸 마지막 번호)
 * - `id: n` + `data: {"kind":…,"title":…,"body":…}` → [Event.Alert]. 턴 · 권한 알림은 누르면 열 타일 `"stream"` 이나 `"chat"` 하나를 더 싣는다
 *   (창마다 같은 이름 · [MAX_TARGET] 을 넘거나 비면 버리고 알림만 띄운다).
 * - `event: status` + `data: {"running":n,"waiting":n,"finished":n}` → [Event.Status] (상시 알림의 AI 타일 수 · 번호 없음 · [MAX_COUNT] 로 자른다).
 *   `data: {}` → [Event.StatusUnknown](메인 PC 가 셀 수 없다). 세 칸 중 일부만 있거나 0 이상 정수가 아니면 버린다.
 * - `:` 로 시작하는 줄(`: ping`)은 살아 있다는 신호일 뿐이다. 모르는 줄 · 깨진 묶음은 조용히 버린다.
 */
class AlertFeed {
    sealed interface Event {
        data class Hello(val epoch: String, val last: Long) : Event
        data class Alert(
            val id: Long,
            val kind: String,
            val title: String,
            val body: String,
            val stream: String? = null,
            val chat: String? = null,
        ) : Event
        data class Status(val running: Int, val waiting: Int, val finished: Int) : Event
        data object StatusUnknown : Event
    }

    private var event: String? = null
    private var id: String? = null
    private val data = StringBuilder()
    private var hasData = false
    private var tooLong = false

    /** 줄 끝 글자를 뗀 한 줄. 빈 줄에서 묶음 하나를 마무리한다. */
    fun line(raw: String): Event? {
        val line = raw.removeSuffix("\r")
        if (line.isEmpty()) return flush()
        if (line.startsWith(":")) return null
        val colon = line.indexOf(':')
        val field = if (colon < 0) line else line.substring(0, colon)
        val value = if (colon < 0) "" else line.substring(colon + 1).removePrefix(" ")
        when (field) {
            "event" -> event = value
            "id" -> id = value
            "data" -> {
                if (hasData) data.append('\n')
                data.append(value)
                hasData = true
                if (data.length > MAX_DATA) {
                    tooLong = true
                    data.setLength(0)
                }
            }
        }
        return null
    }

    private fun flush(): Event? {
        val ev = event
        val idText = id
        val json = if (hasData && !tooLong) data.toString() else null
        event = null
        id = null
        data.setLength(0)
        hasData = false
        tooLong = false
        val o = json?.let(::obj) ?: return null
        return when (ev) {
            "hello" -> (o.opt("epoch") as? String)
                ?.takeIf { it.isNotEmpty() && it.length <= MAX_EPOCH }
                ?.let { Event.Hello(it, (o.opt("last") as? Number)?.toLong()?.coerceAtLeast(0) ?: 0) }
            null, "message" -> {
                val n = idText?.toLongOrNull()?.takeIf { it > 0 } ?: return null
                val kind = o.opt("kind") as? String ?: return null
                val title = (o.opt("title") as? String)?.takeIf { it.isNotEmpty() } ?: return null
                val body = o.opt("body") as? String ?: ""
                val target = { k: String -> (o.opt(k) as? String)?.takeIf { it.isNotEmpty() && it.length <= MAX_TARGET } }
                val stream = target("stream")
                Event.Alert(n, kind, title.take(Bridge.MAX_TITLE), body.take(Bridge.MAX_BODY), stream, if (stream == null) target("chat") else null)
            }
            "status" -> status(o)
            else -> null
        }
    }

    private fun status(o: JSONObject): Event? {
        if (STATUS_KEYS.none(o::has)) return Event.StatusUnknown
        val n = STATUS_KEYS.map { k -> minOf(Bridge.whole(o.opt(k)) ?: return null, MAX_COUNT.toLong()).toInt() }
        return Event.Status(n[0], n[1], n[2])
    }

    private fun obj(text: String): JSONObject? = try {
        JSONTokener(text).nextValue() as? JSONObject
    } catch (_: JSONException) {
        null
    }

    /**
     * 받은 자리(`epoch` · 마지막 `id`). 같은 `epoch` 에서 이미 본 번호는 다시 띄우지 않고, 다시 붙을 때 [query] 로 놓친 것을 청한다.
     * 한 연결 안에서 `hello` 전에 온 알림은 버린다(어느 `epoch` 의 번호인지 모른다).
     */
    class Cursor {
        var epoch: String? = null
            private set
        var last = 0L
            private set
        private var greeted = false

        /** 새 연결을 열 때. */
        fun reset() {
            greeted = false
        }

        /**
         * [fresh] = 서비스가 뜬 뒤 첫 인사다. 그 앞의 알림은 앱이 화면에 있던 동안의 것이라(페이지가 이미 보였다) 관문의 마지막 번호 [serverLast] 로 건너뛴다.
         */
        fun hello(epoch: String, serverLast: Long = 0, fresh: Boolean = false) {
            greeted = true
            if (epoch != this.epoch) {
                this.epoch = epoch
                last = 0
            }
            if (fresh && serverLast > last) last = serverLast
        }

        /** 띄울 새 알림이면 `true` 이고 자리를 옮긴다. */
        fun accept(id: Long): Boolean {
            if (!greeted || id <= last) return false
            last = id
            return true
        }

        /** `?epoch=…&after=…`. 받은 적이 없으면 빈 글(보관분을 청하지 않는다). */
        fun query(): String {
            val e = epoch ?: return ""
            return "?epoch=${java.net.URLEncoder.encode(e, "UTF-8")}&after=$last"
        }
    }

    companion object {
        /** 묶음 하나의 `data` 상한. 넘는 묶음은 버린다. */
        const val MAX_DATA = 16 * 1024
        const val MAX_EPOCH = 64
        /** 누르면 열 타일 id 의 상한. */
        const val MAX_TARGET = 128
        const val MAX_COUNT = 99
        /** [Event.Status] 의 칸 순서와 같다. */
        private val STATUS_KEYS = listOf("running", "waiting", "finished")
    }
}

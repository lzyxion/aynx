package io.github.lzyxion.aynx

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener
import java.util.Base64

/**
 * 페이지 ⇄ 앱 다리(`AynxAndroid`)의 규격. 해석 · 상한 · 이름 다듬기 · 색 해석 · 저장분 출처 판정 · 공유 URI 판정만 두고 Android 클래스에 기대지 않는다.
 *
 * 이 파일이 규격의 기준이다. 폴리필(`src-tauri/src/remote/polyfill.js`) 쪽과 함께 바꾼다.
 * 모든 메시지는 JSON 문자열이고 `t` 로 가른다. 모르는 `t` · 모양이 틀린 것 · 상한을 넘는 것은 조용히 버린다(`parse` 가 `null`).
 *
 * 페이지 → 앱
 * - `{"t":"hello","v":1}` → `{"t":"state","v":1,"notify":"granted"|"default"|"denied","alerts":B,"app":{"version":S,"update":B},"voice":B}`
 *   `alerts` = 턴 완료 · 권한 대기 · 작업안 승인 대기는 앱이 관문 알림 길로 직접 받는다([AlertStream]). 페이지는 그 셋의 폰 알림을 띄우지 않는다.
 *   백그라운드 유지 스위치를 끈 기기는 서비스가 뜨지 않으니 `false` 다(페이지가 그대로 띄운다).
 *   `app.update` = 릴리스 빌드라 Release APK 로 덮어 깔 수 있다(디버그는 패키지 이름이 달라 안 된다). 앱은 설치하지 않는다 ·
 *   페이지가 그 판의 APK 주소를 바깥 브라우저로 연다(docs/invariants.md 전문 13).
 *   0.1.15 앱은 `app` 을 보내지 않는다.
 *   `voice` = 이 기기에 음성 인식 화면(`RecognizerIntent`)을 띄울 앱이 있다. 0.1.16 까지의 앱은 보내지 않는다(페이지는 없음으로 읽는다).
 * - `{"t":"notify-ask","id":N}` → `{"t":"notify-asked","id":N,"notify":…}`
 * - `{"t":"notify","title":S,"body":S}` (title 200자 · body 2000자에서 자른다)
 * - `{"t":"save-begin","id":N,"name":S,"mime":S,"size":N}` · `{"t":"save-chunk","id":N,"data":<base64>}` ·
 *   `{"t":"save-end","id":N}` · `{"t":"save-abort","id":N}` → 끝나면 `{"t":"saved","id":N,"ok":Bool}`
 * - `{"t":"clip-read","id":N}` → `{"t":"clip","id":N,"text":S|null}`
 * - `{"t":"clip-write","text":S}`
 * - `{"t":"chrome","top":C,"bottom":C}` (C = `rgb(…)` · `rgba(…)` · `#rrggbb`)
 * - `{"t":"voice-listen","id":N,"lang":L}` (L = `ko-KR` 꼴 언어 태그) → 시스템 음성 인식 화면 → `{"t":"voice-heard","id":N,"text":S}` ·
 *   못 받았으면 `{"t":"voice-heard","id":N,"text":null,"why":"cancel"|"fail"}`(말없이 닫음 · 빈 결과 = `cancel`).
 *   녹음은 시스템 음성 앱이 한다 — 이 앱에 마이크 권한이 없다. 받은 글은 페이지가 입력 칸에 넣기만 한다(docs/invariants.md 전문 13).
 *
 * 생체 인증 잠금 해제(관문 잠금 해제 쪽의 `gate.js` · 폴리필 재확인이 쓴다 · 저장은 [SavedUnlock] · docs/invariants.md 전문 2 의 예외).
 * 상태 = `none` | `saved` | `off`(이 기기에 강한 생체 인증이 없거나 등록이 없다).
 * - `{"t":"cred-state","id":N}` → `{"t":"cred","id":N,"state":상태}`
 * - `{"t":"cred-save","id":N,"secret":S}` (S 1~1024자) → 생체 인증 창 → `{"t":"cred-saved","id":N,"ok":Bool}`
 * - `{"t":"cred-get","id":N,"why":"unlock"|"reauth"}` → 생체 인증 창 → `{"t":"cred-got","id":N,"secret":S}` ·
 *   실패면 `{"t":"cred-got","id":N,"secret":null,"state":상태}`(취소 · 오류는 `saved` 그대로 · 키가 무효면 지우고 `none`).
 *   저장분이 없으면 생체 인증 창 없이 곧바로 실패로 답한다.
 * - `{"t":"cred-clear"}` — 답 없음. 저장분과 키를 지운다.
 *
 * 공유 받기(다른 앱의 [공유] › Aynx · 저장은 [ShareInbox] · 대기는 한 번에 하나 · 페이지가 끌어온다).
 * - `{"t":"share-peek","id":N}` → `{"t":"share","id":N,"share":null}` 또는
 *   `{"t":"share","id":N,"share":{"sid":K,"text":S|null,"cut":Bool,"files":[{"name":S,"mime":S,"size":N}],"skipped":N}}`.
 *   복사가 아직 안 끝났으면 끝난 뒤 답한다. 글은 [MAX_SHARE_TEXT] 자에서 자르고 `cut`, 파일은 [MAX_SHARE_FILES] 개 · 하나
 *   [MAX_SHARE_FILE] 바이트까지(넘는 것 · 못 읽은 것 · `content://` 가 아닌 것 · 이 앱의 것은 빼고 `skipped` 에 센다).
 * - `{"t":"share-read","id":N,"sid":K,"file":I,"at":OFFSET}` → `{"t":"share-chunk","id":N,"data":<base64>}`
 *   (한 조각 최대 [SHARE_CHUNK] 바이트 · 끝이면 `""` · 실패면 `null`)
 * - `{"t":"share-done","sid":K}` — 답 없음. 그 공유와 캐시를 버린다(sid 가 다르면 무시).
 *
 * 앱 → 페이지(요청 없이)
 * - `{"t":"share-ready"}` — `hello` 를 보낸 페이지에 공유 하나당 한 번. 페이지가 뜬 뒤 대기 중인 공유가 있어도 보낸다.
 */
object Bridge {
    const val NAME = "AynxAndroid"
    const val VERSION = 1

    const val MAX_TITLE = 200
    const val MAX_BODY = 2000
    const val MAX_FILE = 64L * 1024 * 1024
    const val MAX_CHUNK = 1024 * 1024
    const val MAX_SAVES = 4
    const val MAX_CLIP = 1024 * 1024
    const val MAX_NAME = 120
    /** 관문 `MAX_PASSWORD` 와 같은 상한. */
    const val MAX_SECRET = 1024

    const val MAX_SHARE_TEXT = 200_000
    const val MAX_SHARE_FILES = 8
    /** 원격 창 첨부의 실효 상한(15 MB)에 맞춘다. */
    const val MAX_SHARE_FILE = 15L * 1024 * 1024
    const val SHARE_CHUNK = 256 * 1024

    /** 받아 넣을 음성 인식 글의 상한(말 몇 마디라 넉넉하다). */
    const val MAX_VOICE_TEXT = 10_000

    /** 조각 하나(base64) 와 머리를 넉넉히 담는 메시지 상한. 이보다 길면 해석하지 않는다. */
    private const val MAX_MESSAGE = (MAX_CHUNK / 3 + 1) * 4 + 4096
    private const val MAX_SAFE_ID = 9007199254740991L
    private const val MAX_BASE64 = (MAX_CHUNK + 2) / 3 * 4

    sealed interface In {
        data object Hello : In
        data class NotifyAsk(val id: Long) : In
        data class Notify(val title: String, val body: String) : In
        data class SaveBegin(val id: Long, val name: String, val mime: String, val size: Long) : In
        data class SaveChunk(val id: Long, val data: ByteArray) : In {
            override fun equals(other: Any?): Boolean =
                other is SaveChunk && other.id == id && other.data.contentEquals(data)

            override fun hashCode(): Int = id.hashCode() * 31 + data.contentHashCode()
        }
        data class SaveEnd(val id: Long) : In
        data class SaveAbort(val id: Long) : In
        data class ClipRead(val id: Long) : In
        data class ClipWrite(val text: String) : In
        data class Chrome(val top: Int, val bottom: Int) : In
        data class CredState(val id: Long) : In
        /** 쓴 뒤 [secret] 을 0 으로 채운다. */
        class CredSave(val id: Long, val secret: CharArray) : In
        data class CredGet(val id: Long, val why: CredWhy) : In
        data object CredClear : In
        data class SharePeek(val id: Long) : In
        data class ShareRead(val id: Long, val sid: Long, val file: Int, val at: Long) : In
        data class ShareDone(val sid: Long) : In
        data class VoiceListen(val id: Long, val lang: String) : In
    }

    /** 음성 인식 화면의 결과. [Text] 는 첫 후보뿐이다. */
    sealed interface Heard {
        data class Text(val text: String) : Heard
        data object Cancel : Heard
        data object Fail : Heard
    }

    data class AppInfo(val version: String, val update: Boolean)

    data class ShareFile(val name: String, val mime: String, val size: Long)

    data class ShareHead(val sid: Long, val text: String?, val cut: Boolean, val files: List<ShareFile>, val skipped: Int)

    enum class NotifyState(val wire: String) { GRANTED("granted"), DEFAULT("default"), DENIED("denied") }

    enum class CredState(val wire: String) { NONE("none"), SAVED("saved"), OFF("off") }

    enum class CredWhy(val wire: String) { UNLOCK("unlock"), REAUTH("reauth") }

    /** [state] 를 답하고, [discard] 면 저장분을 지운다. */
    data class CredVerdict(val state: CredState, val discard: Boolean)

    /**
     * 저장분을 지금 관문에 내줄 수 있는가. [storedOrigin] = 저장 때의 관문 출처, [complete] = 암호문 · 키가 다 있다,
     * [origin] = 지금 다리를 건 관문 출처. 출처가 다르거나 조각이 빠졌으면 지운다.
     */
    fun credVerdict(available: Boolean, storedOrigin: String?, complete: Boolean, origin: String?): CredVerdict {
        val empty = if (available) CredState.NONE else CredState.OFF
        if (storedOrigin == null) return CredVerdict(empty, false)
        if (!complete || (origin != null && origin != storedOrigin)) return CredVerdict(empty, true)
        return when {
            !available -> CredVerdict(CredState.OFF, false)
            origin == null -> CredVerdict(CredState.NONE, false)
            else -> CredVerdict(CredState.SAVED, false)
        }
    }

    fun parse(message: String?): In? {
        if (message == null || message.length > MAX_MESSAGE) return null
        val o = try {
            JSONTokener(message).nextValue() as? JSONObject
        } catch (_: JSONException) {
            null
        } ?: return null
        return try {
            when (o.opt("t")) {
                "hello" -> if (o.opt("v") == VERSION) In.Hello else null
                "notify-ask" -> id(o)?.let { In.NotifyAsk(it) }
                "notify" -> {
                    val title = o.opt("title") as? String ?: return null
                    val body = o.opt("body") as? String ?: return null
                    In.Notify(title.take(MAX_TITLE), body.take(MAX_BODY))
                }
                "save-begin" -> {
                    val id = id(o) ?: return null
                    val name = o.opt("name") as? String ?: return null
                    val mime = o.opt("mime") as? String ?: return null
                    val size = whole(o.opt("size")) ?: return null
                    if (size > MAX_FILE) return null
                    In.SaveBegin(id, safeFileName(name), safeMime(mime), size)
                }
                "save-chunk" -> {
                    val id = id(o) ?: return null
                    val data = o.opt("data") as? String ?: return null
                    if (data.length > MAX_BASE64) return null
                    val bytes = try {
                        Base64.getDecoder().decode(data)
                    } catch (_: IllegalArgumentException) {
                        return null
                    }
                    if (bytes.size > MAX_CHUNK) return null
                    In.SaveChunk(id, bytes)
                }
                "save-end" -> id(o)?.let { In.SaveEnd(it) }
                "save-abort" -> id(o)?.let { In.SaveAbort(it) }
                "clip-read" -> id(o)?.let { In.ClipRead(it) }
                "clip-write" -> {
                    val text = o.opt("text") as? String ?: return null
                    if (text.length > MAX_CLIP) return null
                    In.ClipWrite(text)
                }
                "chrome" -> {
                    val top = parseColor(o.opt("top") as? String ?: return null) ?: return null
                    val bottom = parseColor(o.opt("bottom") as? String ?: return null) ?: return null
                    In.Chrome(top, bottom)
                }
                "cred-state" -> id(o)?.let { In.CredState(it) }
                "cred-save" -> {
                    val id = id(o) ?: return null
                    val secret = o.opt("secret") as? String ?: return null
                    if (secret.isEmpty() || secret.length > MAX_SECRET) return null
                    In.CredSave(id, secret.toCharArray())
                }
                "cred-get" -> {
                    val id = id(o) ?: return null
                    val why = CredWhy.entries.firstOrNull { it.wire == o.opt("why") } ?: return null
                    In.CredGet(id, why)
                }
                "cred-clear" -> In.CredClear
                "share-peek" -> id(o)?.let { In.SharePeek(it) }
                "share-read" -> {
                    val id = id(o) ?: return null
                    val sid = whole(o.opt("sid")) ?: return null
                    val file = whole(o.opt("file")) ?: return null
                    val at = whole(o.opt("at")) ?: return null
                    if (file >= MAX_SHARE_FILES || at > MAX_SHARE_FILE) return null
                    In.ShareRead(id, sid, file.toInt(), at)
                }
                "share-done" -> whole(o.opt("sid"))?.let { In.ShareDone(it) }
                "voice-listen" -> {
                    val id = id(o) ?: return null
                    val lang = o.opt("lang") as? String ?: return null
                    if (!LANG_TAG.matches(lang)) return null
                    In.VoiceListen(id, lang)
                }
                else -> null
            }
        } catch (_: JSONException) {
            null
        }
    }

    // ── 앱 → 페이지 ──

    fun state(notify: NotifyState, alerts: Boolean, app: AppInfo, voice: Boolean): String =
        JSONObject().put("t", "state").put("v", VERSION).put("notify", notify.wire).put("alerts", alerts)
            .put("app", JSONObject().put("version", app.version).put("update", app.update))
            .put("voice", voice)
            .toString()

    fun notifyAsked(id: Long, notify: NotifyState): String =
        JSONObject().put("t", "notify-asked").put("id", id).put("notify", notify.wire).toString()

    fun saved(id: Long, ok: Boolean): String =
        JSONObject().put("t", "saved").put("id", id).put("ok", ok).toString()

    fun clip(id: Long, text: String?): String =
        JSONObject().put("t", "clip").put("id", id).put("text", text ?: JSONObject.NULL).toString()

    fun cred(id: Long, state: CredState): String =
        JSONObject().put("t", "cred").put("id", id).put("state", state.wire).toString()

    fun credSaved(id: Long, ok: Boolean): String =
        JSONObject().put("t", "cred-saved").put("id", id).put("ok", ok).toString()

    fun credGot(id: Long, secret: String): String =
        JSONObject().put("t", "cred-got").put("id", id).put("secret", secret).toString()

    fun credMissed(id: Long, state: CredState): String =
        JSONObject().put("t", "cred-got").put("id", id).put("secret", JSONObject.NULL).put("state", state.wire).toString()

    fun share(id: Long, head: ShareHead?): String {
        val body: Any = head?.let { h ->
            val files = JSONArray()
            h.files.forEach { files.put(JSONObject().put("name", it.name).put("mime", it.mime).put("size", it.size)) }
            JSONObject()
                .put("sid", h.sid)
                .put("text", h.text ?: JSONObject.NULL)
                .put("cut", h.cut)
                .put("files", files)
                .put("skipped", h.skipped)
        } ?: JSONObject.NULL
        return JSONObject().put("t", "share").put("id", id).put("share", body).toString()
    }

    fun shareChunk(id: Long, data: ByteArray?): String =
        JSONObject().put("t", "share-chunk").put("id", id)
            .put("data", data?.let { Base64.getEncoder().encodeToString(it) } ?: JSONObject.NULL).toString()

    fun shareReady(): String = JSONObject().put("t", "share-ready").toString()

    /** 알림을 눌러 열 곳 — 타일(스트림 · 채팅 id 중 하나) 또는 작업안 화면. 페이지는 폰에서만 고른다(메인 PC 화면은 그대로). */
    data class Open(val stream: String?, val chat: String?, val plans: Boolean) {
        companion object {
            /** 셋 다 없으면 `null` — 앱만 연다. 길이는 [AlertFeed.MAX_TARGET] 에서 이미 걸렀다. */
            fun of(stream: String?, chat: String?, plans: Boolean): Open? {
                val s = stream?.takeIf { it.isNotEmpty() && it.length <= AlertFeed.MAX_TARGET }
                val c = chat?.takeIf { s == null && it.isNotEmpty() && it.length <= AlertFeed.MAX_TARGET }
                return if (s == null && c == null && !plans) null else Open(s, c, plans && s == null && c == null)
            }
        }
    }

    fun open(o: Open): String {
        val j = JSONObject().put("t", "open")
        o.stream?.let { j.put("stream", it) }
        o.chat?.let { j.put("chat", it) }
        if (o.plans) j.put("plans", true)
        return j.toString()
    }

    fun voiceHeard(id: Long, heard: Heard): String {
        val o = JSONObject().put("t", "voice-heard").put("id", id)
        return when (heard) {
            is Heard.Text -> o.put("text", heard.text)
            Heard.Cancel -> o.put("text", JSONObject.NULL).put("why", "cancel")
            Heard.Fail -> o.put("text", JSONObject.NULL).put("why", "fail")
        }.toString()
    }

    // ── 음성 입력 ──

    /** `Activity.RESULT_OK` · `RESULT_CANCELED` 와 같은 값(이 파일은 Android 클래스에 기대지 않는다). */
    const val RESULT_OK = -1
    const val RESULT_CANCELED = 0

    private val LANG_TAG = Regex("[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8}){0,3}")

    /**
     * 음성 인식 화면의 결과를 가른다. [results] = `RecognizerIntent.EXTRA_RESULTS`.
     * 사람이 닫았거나 첫 후보가 비었으면 [Heard.Cancel], 그 밖의 결과 코드(인식 앱의 오류)는 [Heard.Fail].
     */
    fun heard(resultCode: Int, results: List<String?>?): Heard {
        if (resultCode == RESULT_CANCELED) return Heard.Cancel
        if (resultCode != RESULT_OK) return Heard.Fail
        val first = results?.firstOrNull()?.trim()
        if (first.isNullOrEmpty()) return Heard.Cancel
        var end = minOf(first.length, MAX_VOICE_TEXT)
        if (end < first.length && Character.isHighSurrogate(first[end - 1])) end -= 1
        return Heard.Text(first.substring(0, end))
    }

    // ── 공유 받기 ──

    /** 글을 [MAX_SHARE_TEXT] 자에서 자른다. 비었으면 `null`. 두 번째 값 = 잘렸다. 서로게이트 쌍을 가르지 않는다. */
    fun shareText(raw: CharSequence?): Pair<String, Boolean>? {
        if (raw.isNullOrEmpty()) return null
        if (raw.length <= MAX_SHARE_TEXT) return raw.toString() to false
        var end = MAX_SHARE_TEXT
        if (Character.isHighSurrogate(raw[end - 1])) end -= 1
        return raw.subSequence(0, end).toString() to true
    }

    /**
     * 받을 공유 URI 인가. `content://` 만, 그리고 이 앱(디버그 · 릴리스 둘 다)의 authority 는 버린다.
     * 다른 앱이 Aynx 를 시켜 Aynx 의 비공개 파일을 읽어 올리게 하는 길을 막는다. 실제 열린 파일의 경로는 [insideAny] 로 한 번 더 본다.
     */
    fun shareUriAllowed(scheme: String?, authority: String?, ownPackage: String): Boolean {
        if (scheme == null || !scheme.equals("content", ignoreCase = true)) return false
        val a = authority?.lowercase() ?: return false
        if (a.isEmpty()) return false
        return listOf(ownPackage.lowercase(), APP_ID_BASE).none { a == it || a.startsWith("$it.") }
    }

    private const val APP_ID_BASE = "io.github.lzyxion.aynx"

    /** [path] 가 [roots] 중 하나이거나 그 안인가. 빈 뿌리는 무시한다. */
    fun insideAny(path: String, roots: Collection<String>): Boolean = roots.any { r ->
        val root = r.trimEnd('/')
        root.isNotEmpty() && (path == root || path.startsWith("$root/"))
    }

    private val RESERVED = Regex("(?i)(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])")
    private const val WINDOWS_BAD = "/\\:*?\"<>|"

    /**
     * 공유받은 파일 이름을 메인 PC(Windows)에서 쓸 수 있게 다듬는다. 금지 글자 · 제어 글자를 걷고 끝의 점 · 공백을 떼고,
     * 예약 이름(`CON` · `com1.txt` 등)은 앞에 `_` 를 붙인다. 비면 `shared`. 길면 확장자를 남기고 [MAX_NAME] 자로 자른다.
     * 내려받기의 [safeFileName] 과 뜻이 다르다(그쪽은 폰에 저장한다).
     */
    fun shareFileName(raw: String): String {
        var s = buildString {
            for (c in raw) {
                if (c in WINDOWS_BAD || c.code < 0x20 || c.code in 0x7f..0x9f) continue
                append(c)
            }
        }.trim().trimEnd('.', ' ')
        if (s.isEmpty()) return "shared"
        if (RESERVED.matches(s.substringBefore('.').trimEnd())) s = "_$s"
        if (s.length > MAX_NAME) {
            val dot = s.lastIndexOf('.')
            val ext = if (dot > 0 && s.length - dot <= 16) s.substring(dot) else ""
            s = s.take(MAX_NAME - ext.length).trimEnd('.', ' ') + ext
        }
        return s
    }

    /** [taken](소문자로 셈 · Windows 는 대소문자를 가르지 않는다)과 겹치면 `이름-2.확장자` 꼴로 가른다. */
    fun uniqueName(name: String, taken: Set<String>): String {
        if (name.lowercase() !in taken) return name
        val dot = name.lastIndexOf('.')
        val base = if (dot > 0) name.substring(0, dot) else name
        val ext = if (dot > 0) name.substring(dot) else ""
        var n = 2
        while (true) {
            val tail = "-$n$ext"
            val candidate = base.take(MAX_NAME - tail.length) + tail
            if (candidate.lowercase() !in taken) return candidate
            n++
        }
    }

    // ── 다듬기 ──

    /** 경로 구분자 · 제어 글자를 걷는다. 비거나 점뿐이면 `download`. 길면 확장자를 남기고 자른다. */
    fun safeFileName(raw: String): String {
        val cleaned = buildString {
            for (c in raw) {
                if (c == '/' || c == '\\' || c.code < 0x20 || c.code in 0x7f..0x9f) continue
                append(c)
            }
        }.trim()
        if (cleaned.isEmpty() || cleaned.all { it == '.' }) return "download"
        if (cleaned.length <= MAX_NAME) return cleaned
        val dot = cleaned.lastIndexOf('.')
        val ext = if (dot > 0 && cleaned.length - dot <= 16) cleaned.substring(dot) else ""
        return cleaned.take(MAX_NAME - ext.length).trimEnd() + ext
    }

    private val MIME = Regex("[a-zA-Z0-9][a-zA-Z0-9!#$&^_.+-]{0,63}/[a-zA-Z0-9][a-zA-Z0-9!#$&^_.+-]{0,126}")

    fun safeMime(raw: String): String {
        val base = raw.substringBefore(';').trim()
        return if (MIME.matches(base)) base.lowercase() else "application/octet-stream"
    }

    // ── 색 ──

    private val RGB = Regex("rgba?\\(\\s*([0-9.]+)\\s*,\\s*([0-9.]+)\\s*,\\s*([0-9.]+)\\s*(?:,\\s*([0-9.]+%?)\\s*)?\\)")
    private val HEX = Regex("#([0-9a-fA-F]{6})")

    /**
     * 불투명 ARGB. 완전히 투명하면(`rgba(0, 0, 0, 0)` — 바탕을 칠하지 않은 body) `null`.
     * 반투명은 섞을 바탕을 모르니 알파를 버린다.
     */
    fun parseColor(raw: String): Int? {
        val s = raw.trim()
        HEX.matchEntire(s)?.let { return (0xff000000L or it.groupValues[1].toLong(16)).toInt() }
        val m = RGB.matchEntire(s) ?: return null
        if (s.startsWith("rgba") != (m.groupValues[4].isNotEmpty())) return null
        val channels = (1..3).map { channel(m.groupValues[it]) ?: return null }
        val alpha = m.groupValues[4]
        if (alpha.isNotEmpty()) {
            val a = if (alpha.endsWith('%')) alpha.dropLast(1).toDoubleOrNull()?.div(100) else alpha.toDoubleOrNull()
            if (a == null || a < 0 || a > 1) return null
            if (a == 0.0) return null
        }
        return (0xff shl 24) or (channels[0] shl 16) or (channels[1] shl 8) or channels[2]
    }

    /** 밝은 바탕이면 시스템 바 아이콘을 어둡게 둔다. */
    fun isLight(argb: Int): Boolean {
        fun lin(c: Int): Double {
            val v = c / 255.0
            return if (v <= 0.04045) v / 12.92 else Math.pow((v + 0.055) / 1.055, 2.4)
        }
        val l = 0.2126 * lin((argb shr 16) and 0xff) + 0.7152 * lin((argb shr 8) and 0xff) + 0.0722 * lin(argb and 0xff)
        return l > 0.179
    }

    private fun channel(text: String): Int? {
        val v = text.toDoubleOrNull() ?: return null
        if (v < 0 || v > 255) return null
        return Math.round(v).toInt()
    }

    private fun id(o: JSONObject): Long? = whole(o.opt("id"))

    /** 0 이상 · JS 안전 정수 범위의 정수만. 알림 길([AlertFeed])도 쓴다. */
    internal fun whole(v: Any?): Long? {
        val n = when (v) {
            is Int -> v.toLong()
            is Long -> v
            is Double -> if (v % 1.0 == 0.0 && !v.isInfinite()) v.toLong() else return null
            is Number -> v.toDouble().let { if (it % 1.0 == 0.0) it.toLong() else return null }
            else -> return null
        }
        return n.takeIf { it in 0..MAX_SAFE_ID }
    }
}

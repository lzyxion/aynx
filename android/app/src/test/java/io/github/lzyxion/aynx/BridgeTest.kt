package io.github.lzyxion.aynx

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

class BridgeTest {
    @Test
    fun hello() {
        assertEquals(Bridge.In.Hello, Bridge.parse("""{"t":"hello","v":1}"""))
        assertNull(Bridge.parse("""{"t":"hello","v":2}"""))
        assertNull(Bridge.parse("""{"t":"hello"}"""))
    }

    @Test
    fun dropsJunk() {
        assertNull(Bridge.parse(null))
        assertNull(Bridge.parse(""))
        assertNull(Bridge.parse("not json"))
        assertNull(Bridge.parse("[1,2]"))
        assertNull(Bridge.parse("""{"t":"nope"}"""))
        assertNull(Bridge.parse("""{"t":1}"""))
        assertNull(Bridge.parse("""{"t":"notify-ask"}"""))
        assertNull(Bridge.parse("""{"t":"notify-ask","id":"1"}"""))
        assertNull(Bridge.parse("""{"t":"notify-ask","id":-1}"""))
        assertNull(Bridge.parse("""{"t":"notify-ask","id":1.5}"""))
        assertNull(Bridge.parse("""{"t":"notify-ask","id":9007199254740992}"""))
        assertNull(Bridge.parse("x".repeat(3_000_000)))
    }

    @Test
    fun ids() {
        assertEquals(Bridge.In.NotifyAsk(7), Bridge.parse("""{"t":"notify-ask","id":7}"""))
        assertEquals(Bridge.In.NotifyAsk(7), Bridge.parse("""{"t":"notify-ask","id":7.0}"""))
        assertEquals(Bridge.In.ClipRead(9007199254740991), Bridge.parse("""{"t":"clip-read","id":9007199254740991}"""))
        assertEquals(Bridge.In.SaveEnd(3), Bridge.parse("""{"t":"save-end","id":3}"""))
        assertEquals(Bridge.In.SaveAbort(3), Bridge.parse("""{"t":"save-abort","id":3}"""))
    }

    @Test
    fun notifyTruncates() {
        val msg = JSONObject().put("t", "notify").put("title", "a".repeat(500)).put("body", "b".repeat(5000)).toString()
        val n = Bridge.parse(msg) as Bridge.In.Notify
        assertEquals(Bridge.MAX_TITLE, n.title.length)
        assertEquals(Bridge.MAX_BODY, n.body.length)
        assertNull(Bridge.parse("""{"t":"notify","title":"x"}"""))
        assertNull(Bridge.parse("""{"t":"notify","title":1,"body":"x"}"""))
    }

    @Test
    fun saveBegin() {
        val b = Bridge.parse("""{"t":"save-begin","id":1,"name":"../a/b\\c\u0001.txt","mime":"text/plain; charset=utf-8","size":10}""")
        assertEquals(Bridge.In.SaveBegin(1, "..abc.txt", "text/plain", 10), b)
        assertNull(Bridge.parse("""{"t":"save-begin","id":1,"name":"a","mime":"x/y","size":${Bridge.MAX_FILE + 1}}"""))
        assertNull(Bridge.parse("""{"t":"save-begin","id":1,"name":"a","mime":"x/y","size":-1}"""))
        assertNull(Bridge.parse("""{"t":"save-begin","id":1,"name":"a","size":3}"""))
        val odd = Bridge.parse("""{"t":"save-begin","id":1,"name":"a","mime":"<script>","size":3}""") as Bridge.In.SaveBegin
        assertEquals("application/octet-stream", odd.mime)
    }

    @Test
    fun saveChunk() {
        val bytes = byteArrayOf(1, 2, 3, 4, 5)
        val b64 = Base64.getEncoder().encodeToString(bytes)
        val c = Bridge.parse("""{"t":"save-chunk","id":2,"data":"$b64"}""") as Bridge.In.SaveChunk
        assertArrayEquals(bytes, c.data)
        assertNull(Bridge.parse("""{"t":"save-chunk","id":2,"data":"***"}"""))

        val full = Base64.getEncoder().encodeToString(ByteArray(Bridge.MAX_CHUNK))
        assertEquals(Bridge.MAX_CHUNK, (Bridge.parse("""{"t":"save-chunk","id":2,"data":"$full"}""") as Bridge.In.SaveChunk).data.size)
        val over = Base64.getEncoder().encodeToString(ByteArray(Bridge.MAX_CHUNK + 1))
        assertNull(Bridge.parse("""{"t":"save-chunk","id":2,"data":"$over"}"""))
    }

    @Test
    fun clip() {
        assertEquals(Bridge.In.ClipWrite("hi"), Bridge.parse("""{"t":"clip-write","text":"hi"}"""))
        val big = JSONObject().put("t", "clip-write").put("text", "a".repeat(Bridge.MAX_CLIP + 1)).toString()
        assertNull(Bridge.parse(big))
        assertNull(Bridge.parse("""{"t":"clip-write","text":null}"""))
    }

    @Test
    fun chrome() {
        val c = Bridge.parse("""{"t":"chrome","top":"rgb(10, 20, 30)","bottom":"#FFFFFF"}""") as Bridge.In.Chrome
        assertEquals(0xff0a141e.toInt(), c.top)
        assertEquals(0xffffffff.toInt(), c.bottom)
        assertNull(Bridge.parse("""{"t":"chrome","top":"red","bottom":"#ffffff"}"""))
        assertNull(Bridge.parse("""{"t":"chrome","top":"#fff"}"""))
    }

    @Test
    fun activity() {
        assertEquals(Bridge.In.Activity(2, 1), Bridge.parse("""{"t":"activity","running":2,"waiting":1}"""))
        assertEquals(Bridge.In.Activity(0, 0), Bridge.parse("""{"t":"activity","running":0,"waiting":0}"""))
        assertEquals(Bridge.In.Activity(99, 99), Bridge.parse("""{"t":"activity","running":100,"waiting":9007199254740991}"""))
        assertNull(Bridge.parse("""{"t":"activity","running":2}"""))
        assertNull(Bridge.parse("""{"t":"activity","running":-1,"waiting":0}"""))
        assertNull(Bridge.parse("""{"t":"activity","running":1.5,"waiting":0}"""))
        assertNull(Bridge.parse("""{"t":"activity","running":"2","waiting":0}"""))
    }

    @Test
    fun colors() {
        assertEquals(0xff000000.toInt(), Bridge.parseColor("rgb(0,0,0)"))
        assertEquals(0xff0c0d0e.toInt(), Bridge.parseColor(" rgba(12, 13, 14, 0.5) "))
        assertEquals(0xff0c0d0e.toInt(), Bridge.parseColor("rgba(12, 13, 14, 1)"))
        assertEquals(0xff0d0d0d.toInt(), Bridge.parseColor("rgb(12.6, 12.6, 12.6)"))
        assertEquals(0xffabcdef.toInt(), Bridge.parseColor("#abcdef"))
        assertNull(Bridge.parseColor("rgba(0, 0, 0, 0)"))
        assertNull(Bridge.parseColor("rgb(256, 0, 0)"))
        assertNull(Bridge.parseColor("rgb(0, 0)"))
        assertNull(Bridge.parseColor("rgb(0, 0, 0, 1)"))
        assertNull(Bridge.parseColor("rgba(0, 0, 0)"))
        assertNull(Bridge.parseColor("#abc"))
        assertNull(Bridge.parseColor("hsl(0, 0%, 0%)"))
        assertNull(Bridge.parseColor("rgb(0 0 0)"))
        assertTrue(Bridge.isLight(0xffffffff.toInt()))
        assertTrue(Bridge.isLight(0xfff3f4f6.toInt()))
        assertFalse(Bridge.isLight(0xff000000.toInt()))
        assertFalse(Bridge.isLight(0xff1e1f22.toInt()))
    }

    @Test
    fun fileNames() {
        assertEquals("report.pdf", Bridge.safeFileName("report.pdf"))
        assertEquals("etcpasswd", Bridge.safeFileName("/etc/passwd"))
        assertEquals("download", Bridge.safeFileName(""))
        assertEquals("download", Bridge.safeFileName(" / \\ "))
        assertEquals("download", Bridge.safeFileName(".."))
        assertEquals("ab", Bridge.safeFileName("a\u0000\u001f\u007f\u0085b"))
        assertEquals("한글 이름.txt", Bridge.safeFileName("한글 이름.txt"))
        val long = Bridge.safeFileName("x".repeat(300) + ".tar")
        assertEquals(Bridge.MAX_NAME, long.length)
        assertTrue(long.endsWith(".tar"))
    }

    @Test
    fun replies() {
        assertEquals(JSONObject("""{"t":"state","v":1,"notify":"default"}""").toString(),
            JSONObject(Bridge.state(Bridge.NotifyState.DEFAULT)).toString())
        val asked = JSONObject(Bridge.notifyAsked(4, Bridge.NotifyState.GRANTED))
        assertEquals("notify-asked", asked.getString("t"))
        assertEquals(4L, asked.getLong("id"))
        assertEquals("granted", asked.getString("notify"))
        val saved = JSONObject(Bridge.saved(5, false))
        assertEquals("saved", saved.getString("t"))
        assertFalse(saved.getBoolean("ok"))
        val clipNull = JSONObject(Bridge.clip(6, null))
        assertTrue(clipNull.has("text") && clipNull.isNull("text"))
        assertEquals("x\"y", JSONObject(Bridge.clip(6, "x\"y")).getString("text"))
    }

    @Test
    fun credMessages() {
        assertEquals(Bridge.In.CredState(3), Bridge.parse("""{"t":"cred-state","id":3}"""))
        assertNull(Bridge.parse("""{"t":"cred-state"}"""))
        assertEquals(Bridge.In.CredClear, Bridge.parse("""{"t":"cred-clear"}"""))
        assertEquals(Bridge.In.CredGet(4, Bridge.CredWhy.UNLOCK), Bridge.parse("""{"t":"cred-get","id":4,"why":"unlock"}"""))
        assertEquals(Bridge.In.CredGet(4, Bridge.CredWhy.REAUTH), Bridge.parse("""{"t":"cred-get","id":4,"why":"reauth"}"""))
        assertNull(Bridge.parse("""{"t":"cred-get","id":4}"""))
        assertNull(Bridge.parse("""{"t":"cred-get","id":4,"why":"other"}"""))
        assertNull(Bridge.parse("""{"t":"cred-get","why":"unlock"}"""))
    }

    @Test
    fun credSave() {
        val s = Bridge.parse("""{"t":"cred-save","id":5,"secret":"pa\"ss 한글"}""") as Bridge.In.CredSave
        assertEquals(5L, s.id)
        assertArrayEquals("pa\"ss 한글".toCharArray(), s.secret)
        val max = JSONObject().put("t", "cred-save").put("id", 1).put("secret", "a".repeat(Bridge.MAX_SECRET)).toString()
        assertEquals(Bridge.MAX_SECRET, (Bridge.parse(max) as Bridge.In.CredSave).secret.size)
        val over = JSONObject().put("t", "cred-save").put("id", 1).put("secret", "a".repeat(Bridge.MAX_SECRET + 1)).toString()
        assertNull(Bridge.parse(over))
        assertNull(Bridge.parse("""{"t":"cred-save","id":1,"secret":""}"""))
        assertNull(Bridge.parse("""{"t":"cred-save","id":1,"secret":null}"""))
        assertNull(Bridge.parse("""{"t":"cred-save","id":1,"secret":12}"""))
        assertNull(Bridge.parse("""{"t":"cred-save","secret":"x"}"""))
    }

    @Test
    fun credReplies() {
        assertEquals("""{"t":"cred","id":1,"state":"saved"}""".let(::JSONObject).toString(),
            JSONObject(Bridge.cred(1, Bridge.CredState.SAVED)).toString())
        val saved = JSONObject(Bridge.credSaved(2, true))
        assertEquals("cred-saved", saved.getString("t"))
        assertTrue(saved.getBoolean("ok"))
        val got = JSONObject(Bridge.credGot(3, "x\"y"))
        assertEquals("cred-got", got.getString("t"))
        assertEquals("x\"y", got.getString("secret"))
        assertFalse(got.has("state"))
        val missed = JSONObject(Bridge.credMissed(3, Bridge.CredState.NONE))
        assertTrue(missed.isNull("secret"))
        assertEquals("none", missed.getString("state"))
    }

    @Test
    fun shareMessages() {
        assertEquals(Bridge.In.SharePeek(2), Bridge.parse("""{"t":"share-peek","id":2}"""))
        assertNull(Bridge.parse("""{"t":"share-peek"}"""))
        assertEquals(Bridge.In.ShareRead(3, 7, 1, 262144), Bridge.parse("""{"t":"share-read","id":3,"sid":7,"file":1,"at":262144}"""))
        assertNull(Bridge.parse("""{"t":"share-read","id":3,"sid":7,"file":1}"""))
        assertNull(Bridge.parse("""{"t":"share-read","id":3,"sid":7,"file":-1,"at":0}"""))
        assertNull(Bridge.parse("""{"t":"share-read","id":3,"sid":7,"file":${Bridge.MAX_SHARE_FILES},"at":0}"""))
        assertNull(Bridge.parse("""{"t":"share-read","id":3,"sid":7,"file":0,"at":${Bridge.MAX_SHARE_FILE + 1}}"""))
        assertNull(Bridge.parse("""{"t":"share-read","id":3,"sid":"7","file":0,"at":0}"""))
        assertEquals(Bridge.In.ShareDone(7), Bridge.parse("""{"t":"share-done","sid":7}"""))
        assertNull(Bridge.parse("""{"t":"share-done"}"""))
    }

    @Test
    fun shareReplies() {
        val none = JSONObject(Bridge.share(1, null))
        assertEquals("share", none.getString("t"))
        assertEquals(1L, none.getLong("id"))
        assertTrue(none.has("share") && none.isNull("share"))

        val head = Bridge.ShareHead(9, null, false, listOf(Bridge.ShareFile("a.png", "image/png", 12)), 2)
        val s = JSONObject(Bridge.share(4, head)).getJSONObject("share")
        assertEquals(9L, s.getLong("sid"))
        assertTrue(s.isNull("text"))
        assertFalse(s.getBoolean("cut"))
        assertEquals(2, s.getInt("skipped"))
        val f = s.getJSONArray("files").getJSONObject(0)
        assertEquals("a.png", f.getString("name"))
        assertEquals("image/png", f.getString("mime"))
        assertEquals(12L, f.getLong("size"))
        assertEquals("hi\"", JSONObject(Bridge.share(4, head.copy(text = "hi\"", cut = true))).getJSONObject("share").getString("text"))

        val chunk = JSONObject(Bridge.shareChunk(5, byteArrayOf(1, 2, 3)))
        assertEquals("share-chunk", chunk.getString("t"))
        assertArrayEquals(byteArrayOf(1, 2, 3), Base64.getDecoder().decode(chunk.getString("data")))
        assertEquals("", JSONObject(Bridge.shareChunk(5, ByteArray(0))).getString("data"))
        assertTrue(JSONObject(Bridge.shareChunk(5, null)).isNull("data"))
        assertEquals("""{"t":"share-ready"}""", Bridge.shareReady())
    }

    @Test
    fun shareText() {
        assertNull(Bridge.shareText(null))
        assertNull(Bridge.shareText(""))
        assertEquals("hi" to false, Bridge.shareText(StringBuilder("hi")))
        val (cut, wasCut) = Bridge.shareText("a".repeat(Bridge.MAX_SHARE_TEXT + 5))!!
        assertTrue(wasCut)
        assertEquals(Bridge.MAX_SHARE_TEXT, cut.length)
        assertEquals(false, Bridge.shareText("a".repeat(Bridge.MAX_SHARE_TEXT))!!.second)
        // 서로게이트 쌍을 가르지 않는다
        val emoji = "a".repeat(Bridge.MAX_SHARE_TEXT - 1) + "😀"
        val (e, eCut) = Bridge.shareText(emoji)!!
        assertTrue(eCut)
        assertEquals(Bridge.MAX_SHARE_TEXT - 1, e.length)
    }

    @Test
    fun shareUris() {
        val own = "io.github.lzyxion.aynx.dev"
        assertTrue(Bridge.shareUriAllowed("content", "media", own))
        assertTrue(Bridge.shareUriAllowed("content", "com.example.app.fileprovider", own))
        assertTrue(Bridge.shareUriAllowed("CONTENT", "com.android.providers.media.documents", own))
        assertFalse(Bridge.shareUriAllowed("file", "", own))
        assertFalse(Bridge.shareUriAllowed("file", null, own))
        assertFalse(Bridge.shareUriAllowed("http", "example.com", own))
        assertFalse(Bridge.shareUriAllowed(null, "media", own))
        assertFalse(Bridge.shareUriAllowed("content", null, own))
        assertFalse(Bridge.shareUriAllowed("content", "", own))
        assertFalse(Bridge.shareUriAllowed("content", own, own))
        assertFalse(Bridge.shareUriAllowed("content", "$own.androidx-startup", own))
        assertFalse(Bridge.shareUriAllowed("content", "IO.GITHUB.LZYXION.AYNX.fileprovider", own))
        assertFalse(Bridge.shareUriAllowed("content", "io.github.lzyxion.aynx", "io.github.lzyxion.aynx"))
        // 이름이 비슷할 뿐인 다른 앱은 받는다
        assertTrue(Bridge.shareUriAllowed("content", "io.github.lzyxion.aynxother", own))

        val roots = listOf("/data/user/0/$own", "/data/data/$own/")
        assertTrue(Bridge.insideAny("/data/user/0/$own/app_webview/Default/Cookies", roots))
        assertTrue(Bridge.insideAny("/data/data/$own", roots))
        assertFalse(Bridge.insideAny("/data/user/0/${own}x/a", roots))
        assertFalse(Bridge.insideAny("/storage/emulated/0/Pictures/a.png", roots))
        assertFalse(Bridge.insideAny("/x", listOf("", "/")))
    }

    @Test
    fun shareFileNames() {
        assertEquals("report.pdf", Bridge.shareFileName("report.pdf"))
        assertEquals("abcdefghi.txt", Bridge.shareFileName("a/b\\c:d*e?f\"g<h>i|.txt"))
        assertEquals("ab", Bridge.shareFileName("a\u0000\u001f\u007f\u0085b"))
        assertEquals("name", Bridge.shareFileName("name. . "))
        assertEquals("shared", Bridge.shareFileName(""))
        assertEquals("shared", Bridge.shareFileName("..."))
        assertEquals("shared", Bridge.shareFileName(" :*? "))
        assertEquals("_CON", Bridge.shareFileName("CON"))
        assertEquals("_con.txt", Bridge.shareFileName("con.txt"))
        assertEquals("_Com1.tar.gz", Bridge.shareFileName("Com1.tar.gz"))
        assertEquals("_LPT9", Bridge.shareFileName("LPT9"))
        assertEquals("COM10", Bridge.shareFileName("COM10"))
        assertEquals("console.txt", Bridge.shareFileName("console.txt"))
        assertEquals("한글 사진.jpg", Bridge.shareFileName("한글 사진.jpg"))
        val long = Bridge.shareFileName("x".repeat(300) + ".jpeg")
        assertEquals(Bridge.MAX_NAME, long.length)
        assertTrue(long.endsWith(".jpeg"))
        // 내려받기 다듬기는 그대로(콜론을 남긴다)
        assertEquals("a:b", Bridge.safeFileName("a:b"))
    }

    @Test
    fun shareUniqueNames() {
        assertEquals("a.png", Bridge.uniqueName("a.png", emptySet()))
        assertEquals("a-2.png", Bridge.uniqueName("a.png", setOf("a.png")))
        assertEquals("A-3.png", Bridge.uniqueName("A.png", setOf("a.png", "a-2.png")))
        assertEquals("noext-2", Bridge.uniqueName("noext", setOf("noext")))
        val long = "y".repeat(Bridge.MAX_NAME - 4) + ".png"
        val u = Bridge.uniqueName(long, setOf(long.lowercase()))
        assertEquals(Bridge.MAX_NAME, u.length)
        assertTrue(u.endsWith("-2.png"))
    }

    @Test
    fun credOriginBinding() {
        val gate = "https://my-pc.tailnet.ts.net"
        val other = "https://other-pc.tailnet.ts.net"
        fun v(available: Boolean, stored: String?, complete: Boolean, origin: String?) =
            Bridge.credVerdict(available, stored, complete, origin)

        assertEquals(Bridge.CredVerdict(Bridge.CredState.SAVED, false), v(true, gate, true, gate))
        // 출처가 다르면 내주지 않고 지운다
        assertEquals(Bridge.CredVerdict(Bridge.CredState.NONE, true), v(true, gate, true, other))
        assertEquals(Bridge.CredVerdict(Bridge.CredState.NONE, true), v(true, gate, true, "$gate:8443"))
        assertEquals(Bridge.CredVerdict(Bridge.CredState.NONE, true), v(true, gate, true, "http://my-pc.tailnet.ts.net"))
        // 조각이 빠졌으면(키 없음 등) 지운다
        assertEquals(Bridge.CredVerdict(Bridge.CredState.NONE, true), v(true, gate, false, gate))
        // 생체 인증이 없으면 off, 저장분은 남긴다
        assertEquals(Bridge.CredVerdict(Bridge.CredState.OFF, false), v(false, gate, true, gate))
        assertEquals(Bridge.CredVerdict(Bridge.CredState.OFF, false), v(false, null, false, gate))
        assertEquals(Bridge.CredVerdict(Bridge.CredState.OFF, true), v(false, gate, true, other))
        // 저장분 없음
        assertEquals(Bridge.CredVerdict(Bridge.CredState.NONE, false), v(true, null, false, gate))
        // 지금 출처를 모르면 내주지 않지만 지우지도 않는다
        assertEquals(Bridge.CredVerdict(Bridge.CredState.NONE, false), v(true, gate, true, null))
    }
}

package io.github.lzyxion.aynx

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GateAddressTest {
    private fun release(s: String) = GateAddress.normalize(s, allowLoopbackHttp = false)
    private fun debug(s: String) = GateAddress.normalize(s, allowLoopbackHttp = true)

    @Test
    fun acceptsTsNetForms() {
        val want = "https://my-pc.tailnet.ts.net"
        assertEquals(want, release("my-pc.tailnet.ts.net"))
        assertEquals(want, release("  https://my-pc.tailnet.ts.net/  "))
        assertEquals(want, release("HTTPS://My-PC.Tailnet.TS.net"))
        assertEquals(want, release("https://my-pc.tailnet.ts.net:443/"))
        assertEquals(want, release("my-pc.tailnet.ts.net/some/path?q=1#x"))
        assertEquals("https://my-pc.tailnet.ts.net:8443", release("my-pc.tailnet.ts.net:8443"))
        assertEquals("https://my-pc.tailnet.ts.net:8443", release("https://my-pc.tailnet.ts.net:8443/"))
    }

    @Test
    fun rejectsOthers() {
        assertNull(release(""))
        assertNull(release("   "))
        assertNull(release("http://my-pc.tailnet.ts.net"))
        assertNull(release("ftp://my-pc.tailnet.ts.net"))
        assertNull(release("example.com"))
        assertNull(release("ts.net"))
        assertNull(release(".ts.net"))
        assertNull(release("my-pc.tailnet.ts.net.evil.com"))
        assertNull(release("evilts.net"))
        assertNull(release("https://user:pw@my-pc.tailnet.ts.net"))
        assertNull(release("https://my-pc.tailnet.ts.net:0"))
        assertNull(release("https://my-pc.tailnet.ts.net:70000"))
        assertNull(release("my book.tailnet.ts.net"))
        assertNull(release("-bad.tailnet.ts.net"))
        assertNull(release("javascript:alert(1)"))
    }

    @Test
    fun loopbackOnlyInDebug() {
        assertNull(release("http://127.0.0.1:1420"))
        assertNull(release("127.0.0.1:1420"))
        assertNull(release("http://localhost:1420"))
        assertEquals("http://127.0.0.1:1420", debug("http://127.0.0.1:1420/"))
        assertEquals("http://127.0.0.1:1420", debug("127.0.0.1:1420"))
        assertEquals("http://localhost:1420", debug("http://LOCALHOST:1420"))
        assertNull(debug("http://10.0.2.2:1420"))
        assertNull(debug("http://example.com:1420"))
        assertEquals("https://my-pc.tailnet.ts.net", debug("my-pc.tailnet.ts.net"))
    }

    @Test
    fun sameOrigin() {
        val o = "https://my-pc.tailnet.ts.net"
        assertTrue(GateAddress.sameOrigin("https://my-pc.tailnet.ts.net/", o))
        assertTrue(GateAddress.sameOrigin("https://my-pc.tailnet.ts.net:443/x?y", o))
        assertFalse(GateAddress.sameOrigin("https://my-pc.tailnet.ts.net:8443/", o))
        assertFalse(GateAddress.sameOrigin("http://my-pc.tailnet.ts.net/", o))
        assertFalse(GateAddress.sameOrigin("https://other.tailnet.ts.net/", o))
        assertFalse(GateAddress.sameOrigin("intent://x#Intent;end", o))
        assertFalse(GateAddress.sameOrigin("about:blank", o))
        assertEquals("http://127.0.0.1:1420", GateAddress.origin("http", "127.0.0.1", 1420))
        assertEquals(o, GateAddress.origin("https", "my-pc.tailnet.ts.net", -1))
    }

    @Test
    fun relayAddress() {
        val gate = "https://my-pc.tailnet.ts.net"
        fun relay(url: String, g: String = gate, debug: Boolean = false) = GateAddress.isRelay(url, g, debug)
        assertTrue(relay("https://my-pc.tailnet.ts.net:8443/.aynx-relay/open?t=abc"))
        assertTrue(relay("HTTPS://My-PC.tailnet.ts.net:8443/"))
        assertTrue(relay("https://my-pc.tailnet.ts.net:8443"))
        // 자리 넷(8443–8446)
        for (port in 8444..8446) assertTrue(relay("https://my-pc.tailnet.ts.net:$port/.aynx-relay/open?t=abc"))
        assertFalse(relay("https://my-pc.tailnet.ts.net:8442/"))
        assertFalse(relay("https://my-pc.tailnet.ts.net:8447/"))
        // 관문 자신 · 포트 생략 · 같은 이름의 다른 포트
        assertFalse(relay("https://my-pc.tailnet.ts.net/"))
        assertFalse(relay("https://my-pc.tailnet.ts.net:443/"))
        assertFalse(relay("https://my-pc.tailnet.ts.net:8080/"))
        // 다른 이름의 8443 · 비슷한 이름
        assertFalse(relay("https://other.tailnet.ts.net:8443/"))
        assertFalse(relay("https://my-pc.tailnet.ts.net.evil.com:8443/"))
        // http/https 섞임
        assertFalse(relay("http://my-pc.tailnet.ts.net:8443/"))
        assertFalse(relay("http://my-pc.tailnet.ts.net:8443/", debug = true))
        // 사용자 정보
        assertFalse(relay("https://user@my-pc.tailnet.ts.net:8443/"))
        assertFalse(relay("https://my-pc.tailnet.ts.net:8443@evil.com/"))
        assertFalse(relay("https://user:pw@my-pc.tailnet.ts.net:8443/"))
        // 다른 스킴 · 읽을 수 없는 주소
        assertFalse(relay("intent://my-pc.tailnet.ts.net:8443/#Intent;end"))
        assertFalse(relay("javascript:alert(1)"))
        assertFalse(relay("about:blank"))
        assertFalse(relay("not a url"))
        // 관문이 8443 이면 그것은 관문 자신이다
        assertFalse(relay("https://my-pc.tailnet.ts.net:8443/", g = "https://my-pc.tailnet.ts.net:8443"))
    }

    @Test
    fun relayAddressOnLoopbackGate() {
        val gate = "http://127.0.0.1:47822"
        assertTrue(GateAddress.isRelay("http://127.0.0.1:47824/.aynx-relay/open?t=abc", gate, allowLoopbackHttp = true))
        assertTrue(GateAddress.isRelay("http://127.0.0.1:47823/", gate, allowLoopbackHttp = true))
        for (port in listOf(47825, 47826, 47827, 47828, 47829, 47830)) {
            assertTrue(GateAddress.isRelay("http://127.0.0.1:$port/", gate, allowLoopbackHttp = true))
        }
        assertFalse(GateAddress.isRelay("http://127.0.0.1:47831/", gate, allowLoopbackHttp = true))
        assertFalse(GateAddress.isRelay("http://127.0.0.1:47824/", gate, allowLoopbackHttp = false))
        assertFalse(GateAddress.isRelay("http://127.0.0.1:5173/", gate, allowLoopbackHttp = true))
        assertFalse(GateAddress.isRelay("http://127.0.0.1:47822/", gate, allowLoopbackHttp = true))
        assertFalse(GateAddress.isRelay("http://localhost:47824/", gate, allowLoopbackHttp = true))
        assertFalse(GateAddress.isRelay("http://10.0.2.2:47824/", gate, allowLoopbackHttp = true))
        assertFalse(GateAddress.isRelay("https://127.0.0.1:47824/", gate, allowLoopbackHttp = true))
        assertFalse(GateAddress.isRelay("http://u@127.0.0.1:47824/", gate, allowLoopbackHttp = true))
        // 관문이 https 면 중계도 8443 의 https 뿐이다
        assertFalse(GateAddress.isRelay("http://127.0.0.1:47824/", "https://127.0.0.1:47822", allowLoopbackHttp = true))
        assertTrue(GateAddress.isRelay("https://127.0.0.1:8443/", "https://127.0.0.1:47822", allowLoopbackHttp = true))
    }

    @Test
    fun isHttp() {
        assertTrue(GateAddress.isHttp("https://example.com/"))
        assertTrue(GateAddress.isHttp("http://example.com/"))
        assertFalse(GateAddress.isHttp("intent://x"))
        assertFalse(GateAddress.isHttp("mailto:a@b.c"))
        assertFalse(GateAddress.isHttp("about:blank"))
    }
}

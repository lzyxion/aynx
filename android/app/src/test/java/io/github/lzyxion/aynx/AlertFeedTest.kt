package io.github.lzyxion.aynx

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertFeedTest {
    private fun read(text: String): List<AlertFeed.Event> {
        val feed = AlertFeed()
        return text.split("\n").mapNotNull(feed::line)
    }

    @Test
    fun helloThenAlerts() {
        val events = read(
            "event: hello\ndata: {\"epoch\":\"e1\",\"last\":4}\n\n" +
                ": ping\n\n" +
                "id: 1\ndata: {\"kind\":\"stop\",\"title\":\"Aynx · proj\",\"body\":\"Claude 작업이 끝났습니다\"}\n\n" +
                "id: 2\r\ndata: {\"kind\":\"permission\",\"title\":\"T\",\"body\":\"B\"}\r\n\r\n",
        )
        assertEquals(
            listOf(
                AlertFeed.Event.Hello("e1", 4),
                AlertFeed.Event.Alert(1, "stop", "Aynx · proj", "Claude 작업이 끝났습니다"),
                AlertFeed.Event.Alert(2, "permission", "T", "B"),
            ),
            events,
        )
    }

    @Test
    fun openTarget() {
        val long = "x".repeat(AlertFeed.MAX_TARGET + 1)
        assertEquals(
            listOf(
                AlertFeed.Event.Alert(4, "stop", "T", "B", stream = "s-1"),
                AlertFeed.Event.Alert(5, "permission", "T", "B", chat = "ct-1"),
                AlertFeed.Event.Alert(6, "stop", "T", "B", stream = "s-2"),
                AlertFeed.Event.Alert(7, "stop", "T", "B"),
            ),
            read(
                "id: 4\ndata: {\"kind\":\"stop\",\"title\":\"T\",\"body\":\"B\",\"stream\":\"s-1\"}\n\n" +
                    "id: 5\ndata: {\"kind\":\"permission\",\"title\":\"T\",\"body\":\"B\",\"chat\":\"ct-1\"}\n\n" +
                    // 둘 다 오면 스트림만
                    "id: 6\ndata: {\"kind\":\"stop\",\"title\":\"T\",\"body\":\"B\",\"stream\":\"s-2\",\"chat\":\"ct-2\"}\n\n" +
                    // 너무 길거나 빈 값은 버리고 알림만
                    "id: 7\ndata: {\"kind\":\"stop\",\"title\":\"T\",\"body\":\"B\",\"stream\":\"$long\",\"chat\":\"\"}\n\n",
            ),
        )
    }

    @Test
    fun noSpaceAfterColonAndUnknownKind() {
        assertEquals(
            listOf(AlertFeed.Event.Alert(3, "later", "T", "")),
            read("id:3\ndata:{\"kind\":\"later\",\"title\":\"T\"}\n\n"),
        )
    }

    @Test
    fun dropsJunk() {
        assertEquals(
            emptyList<AlertFeed.Event>(),
            read(
                // 깨진 JSON · 번호 없음 · 0 · 음수 · 글자 번호 · 제목 없음 · 모르는 사건 · 빈 epoch · data 없음
                "id: 1\ndata: {broken\n\n" +
                    "data: {\"kind\":\"stop\",\"title\":\"T\",\"body\":\"B\"}\n\n" +
                    "id: 0\ndata: {\"kind\":\"stop\",\"title\":\"T\"}\n\n" +
                    "id: -2\ndata: {\"kind\":\"stop\",\"title\":\"T\"}\n\n" +
                    "id: x\ndata: {\"kind\":\"stop\",\"title\":\"T\"}\n\n" +
                    "id: 4\ndata: {\"kind\":\"stop\",\"body\":\"B\"}\n\n" +
                    "id: 5\ndata: {\"title\":\"T\"}\n\n" +
                    "event: other\nid: 6\ndata: {\"kind\":\"stop\",\"title\":\"T\"}\n\n" +
                    "event: hello\ndata: {\"epoch\":\"\"}\n\n" +
                    "event: hello\ndata: [1]\n\n" +
                    "id: 7\n\n" +
                    "retry: 10\nwhatever\n\n",
            ),
        )
    }

    @Test
    fun unknownLinesInsideBlockAreIgnored() {
        assertEquals(
            listOf(AlertFeed.Event.Alert(8, "plan", "T", "B")),
            read("id: 8\nretry: 5\nfoo: bar\ndata: {\"kind\":\"plan\",\"title\":\"T\",\"body\":\"B\"}\n\n"),
        )
    }

    @Test
    fun truncatesAndCapsData() {
        val long = read("id: 1\ndata: {\"kind\":\"stop\",\"title\":\"${"a".repeat(500)}\",\"body\":\"${"b".repeat(5000)}\"}\n\n")
        val a = long.single() as AlertFeed.Event.Alert
        assertEquals(Bridge.MAX_TITLE, a.title.length)
        assertEquals(Bridge.MAX_BODY, a.body.length)
        val huge = "x".repeat(AlertFeed.MAX_DATA + 1)
        assertEquals(emptyList<AlertFeed.Event>(), read("id: 2\ndata: {\"kind\":\"stop\",\"title\":\"$huge\"}\n\n"))
        // 버린 묶음 뒤에도 이어 읽는다
        val feed = AlertFeed()
        "id: 2\ndata: $huge\n\nid: 3\ndata: {\"kind\":\"stop\",\"title\":\"T\"}".split("\n").forEach { assertNull(feed.line(it)) }
        assertEquals(AlertFeed.Event.Alert(3, "stop", "T", ""), feed.line(""))
    }

    @Test
    fun status() {
        assertEquals(
            listOf(
                AlertFeed.Event.Hello("e1", 0),
                AlertFeed.Event.Status(2, 1, 3),
                AlertFeed.Event.Status(0, 0, 0),
                AlertFeed.Event.Status(AlertFeed.MAX_COUNT, AlertFeed.MAX_COUNT, AlertFeed.MAX_COUNT),
                AlertFeed.Event.Status(3, 0, 0),
                AlertFeed.Event.StatusUnknown,
            ),
            read(
                "event: hello\ndata: {\"epoch\":\"e1\",\"last\":0}\n\n" +
                    "event: status\ndata: {\"running\":2,\"waiting\":1,\"finished\":3}\n\n" +
                    "event: status\ndata: {\"running\":0,\"waiting\":0,\"finished\":0}\n\n" +
                    "event: status\ndata: {\"running\":100,\"waiting\":9007199254740991,\"finished\":250}\n\n" +
                    "event:status\r\ndata:{\"running\":3.0,\"waiting\":0,\"finished\":0}\r\n\r\n" +
                    "event: status\ndata: {}\n\n",
            ),
        )
    }

    @Test
    fun statusDropsJunk() {
        assertEquals(
            emptyList<AlertFeed.Event>(),
            read(
                // 일부만(두 칸 옛 몸 포함) · 음수 · 소수 · 글자 · null · 너무 큼 · 배열 · 깨진 JSON · data 없음
                "event: status\ndata: {\"running\":2}\n\n" +
                    "event: status\ndata: {\"waiting\":1}\n\n" +
                    "event: status\ndata: {\"finished\":1}\n\n" +
                    "event: status\ndata: {\"running\":2,\"waiting\":1}\n\n" +
                    "event: status\ndata: {\"running\":2,\"finished\":1}\n\n" +
                    "event: status\ndata: {\"running\":-1,\"waiting\":0,\"finished\":0}\n\n" +
                    "event: status\ndata: {\"running\":0,\"waiting\":0,\"finished\":-1}\n\n" +
                    "event: status\ndata: {\"running\":1.5,\"waiting\":0,\"finished\":0}\n\n" +
                    "event: status\ndata: {\"running\":0,\"waiting\":0,\"finished\":0.5}\n\n" +
                    "event: status\ndata: {\"running\":\"2\",\"waiting\":0,\"finished\":0}\n\n" +
                    "event: status\ndata: {\"running\":0,\"waiting\":0,\"finished\":\"1\"}\n\n" +
                    "event: status\ndata: {\"running\":null,\"waiting\":0,\"finished\":0}\n\n" +
                    "event: status\ndata: {\"running\":0,\"waiting\":0,\"finished\":null}\n\n" +
                    "event: status\ndata: {\"running\":9007199254740992,\"waiting\":0,\"finished\":0}\n\n" +
                    "event: status\ndata: {\"running\":0,\"waiting\":0,\"finished\":9007199254740992}\n\n" +
                    "event: status\ndata: [2,1]\n\n" +
                    "event: status\ndata: {broken\n\n" +
                    "event: status\n\n",
            ),
        )
    }

    @Test
    fun cursorSkipsSeenAndResetsOnNewEpoch() {
        val c = AlertFeed.Cursor()
        assertEquals("", c.query())
        c.reset()
        assertFalse(c.accept(1)) // hello 전
        c.hello("e1")
        assertTrue(c.accept(1))
        assertTrue(c.accept(2))
        assertFalse(c.accept(2))
        assertFalse(c.accept(1))
        assertEquals("?epoch=e1&after=2", c.query())

        // 다시 붙음 · 같은 epoch 의 보관분
        c.reset()
        c.hello("e1")
        assertFalse(c.accept(2))
        assertTrue(c.accept(3))

        // 메인 PC 앱이 다시 떴다 · 번호가 1부터
        c.reset()
        c.hello("e2")
        assertTrue(c.accept(1))
        assertEquals("?epoch=e2&after=1", c.query())
    }

    @Test
    fun freshHelloSkipsWhatThePageAlreadyShowed() {
        val c = AlertFeed.Cursor()
        c.hello("e1")
        assertTrue(c.accept(2))

        // 앱이 화면에 있던 동안 관문이 3~5 를 냈다 · 서비스가 새로 떴다
        c.reset()
        c.hello("e1", serverLast = 5, fresh = true)
        assertFalse(c.accept(4))
        assertTrue(c.accept(6))
        assertEquals("?epoch=e1&after=6", c.query())

        // 같은 서비스 안의 다시 붙기는 놓친 것을 받는다
        c.reset()
        c.hello("e1", serverLast = 8)
        assertTrue(c.accept(7))
        assertTrue(c.accept(8))

        // 새 epoch 의 첫 인사도 그 앞을 건너뛴다
        c.reset()
        c.hello("e2", serverLast = 3, fresh = true)
        assertFalse(c.accept(3))
        assertTrue(c.accept(4))
    }

    @Test
    fun cursorEncodesEpoch() {
        val c = AlertFeed.Cursor()
        c.hello("a b&c")
        assertEquals("?epoch=a+b%26c&after=0", c.query())
    }
}

package io.github.lzyxion.aynx

import java.net.URI
import java.net.URISyntaxException
import java.util.Locale

/**
 * 관문 주소 정규화 · 출처 비교. Android 클래스에 기대지 않는다(JVM 단위 시험).
 *
 * 결과는 늘 `scheme://host[:port]` 꼴의 출처다. 기본 포트(https 443 · http 80)는 적지 않는다.
 * `addWebMessageListener` 의 허용 출처 규칙과 `sourceOrigin` 비교가 같은 꼴을 써야 하기 때문이다.
 */
object GateAddress {
    private const val TS_NET = ".ts.net"
    private val LOOPBACK = setOf("127.0.0.1", "localhost")
    private val LABEL = Regex("[a-z0-9]([a-z0-9-]*[a-z0-9])?")
    /** 중계 자리 넷의 tailnet 포트(`relay_rules::Slot`). */
    private val RELAY_PUBLIC_PORTS = 8443..8446
    /** 데스크톱 릴리스 · 개발 빌드의 중계 리스너 포트(`instance::relay_ports` 의 두 벌). */
    private val RELAY_LOOPBACK_PORTS = setOf(47823, 47825, 47827, 47829, 47824, 47826, 47828, 47830)

    /** 받을 수 없는 주소면 `null`. [allowLoopbackHttp] 는 디버그 빌드만 켠다. */
    fun normalize(input: String, allowLoopbackHttp: Boolean): String? {
        val text = input.trim()
        if (text.isEmpty() || text.any { it.isWhitespace() || it.code < 0x20 }) return null
        val hasScheme = text.contains("://")
        val uri = parse(if (hasScheme) text else "https://$text") ?: return null
        if (uri.rawUserInfo != null) return null
        val host = uri.host?.lowercase(Locale.ROOT) ?: return null
        val port = uri.port
        if (port != -1 && port !in 1..65535) return null

        val loopback = host in LOOPBACK
        val scheme = when {
            loopback && allowLoopbackHttp && !hasScheme -> "http"
            else -> uri.scheme?.lowercase(Locale.ROOT) ?: return null
        }
        return when {
            scheme == "https" && isTsNet(host) -> origin(scheme, host, port)
            loopback && allowLoopbackHttp && (scheme == "http" || scheme == "https") -> origin(scheme, host, port)
            else -> null
        }
    }

    /** [url] 이 [origin](정규화된 출처)과 같은 출처인가. */
    fun sameOrigin(url: String, origin: String): Boolean = originOf(url) == origin

    /** 주소의 출처. http(s) 가 아니거나 읽을 수 없으면 `null`. */
    fun originOf(url: String): String? {
        val uri = parse(url) ?: return null
        val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return null
        if (scheme != "http" && scheme != "https") return null
        val host = uri.host?.lowercase(Locale.ROOT) ?: return null
        return origin(scheme, host, uri.port)
    }

    fun origin(scheme: String, host: String, port: Int): String {
        val s = scheme.lowercase(Locale.ROOT)
        val defaultPort = (s == "https" && port == 443) || (s == "http" && port == 80)
        return if (port == -1 || defaultPort) "$s://${host.lowercase(Locale.ROOT)}" else "$s://${host.lowercase(Locale.ROOT)}:$port"
    }

    /**
     * [url] 이 관문 [gate](정규화된 출처)의 "로컬 서버 보기" 중계 주소인가. 서버 `remote_relay_ticket` 이 내는 출처와 같은 꼴만 받는다:
     * 관문과 같은 이름의 https 8443–8446(중계 자리 넷), 그리고 [allowLoopbackHttp] 일 때 루프백 http 관문과 같은 이름의
     * 중계 리스너 포트(`instance::relay_ports` — 관문에 이름이 없으면 서버가 `http://127.0.0.1:<그 포트>` 를 낸다).
     * 관문 자신과 사용자 정보가 든 주소는 아니다.
     */
    fun isRelay(url: String, gate: String, allowLoopbackHttp: Boolean): Boolean {
        val uri = parse(url) ?: return false
        if (uri.rawUserInfo != null) return false
        val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return false
        val host = uri.host?.lowercase(Locale.ROOT) ?: return false
        val g = parse(gate) ?: return false
        val gScheme = g.scheme?.lowercase(Locale.ROOT) ?: return false
        val gHost = g.host?.lowercase(Locale.ROOT) ?: return false
        if (host != gHost || origin(scheme, host, uri.port) == gate) return false
        return when (scheme) {
            "https" -> gScheme == "https" && uri.port in RELAY_PUBLIC_PORTS
            "http" -> allowLoopbackHttp && gScheme == "http" && host in LOOPBACK && uri.port in RELAY_LOOPBACK_PORTS
            else -> false
        }
    }

    fun isHttp(url: String): Boolean {
        val scheme = parse(url)?.scheme?.lowercase(Locale.ROOT)
        return scheme == "http" || scheme == "https"
    }

    private fun isTsNet(host: String): Boolean {
        if (!host.endsWith(TS_NET) || host.length == TS_NET.length) return false
        return host.split('.').all { it.length in 1..63 && LABEL.matches(it) }
    }

    private fun parse(text: String): URI? = try {
        URI(text)
    } catch (_: URISyntaxException) {
        null
    }
}

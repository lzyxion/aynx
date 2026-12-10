package io.github.lzyxion.aynx

import java.net.URI
import java.net.URISyntaxException
import java.util.Locale

/**
 * 앱 안 업데이트의 순수 규칙(버전 해석 · 비교 · 주소 짓기 · 리다이렉트 허용 · 설치 전 확인). Android 클래스에 기대지 않는다(JVM 단위 시험).
 *
 * 지켜야 할 것(docs/invariants.md 전문 13 · 2026-12-10 사용자 결정)
 * - 페이지가 주는 것은 버전 숫자뿐이다. 주소는 여기서 그 숫자로만 짓고, 리다이렉트는 GitHub 의 https 호스트로만 따라간다.
 * - 받은 APK 는 패키지 · 버전 이름 · 버전 코드 · 서명 인증서가 모두 맞을 때만 설치로 넘긴다([verify]).
 */
object AppUpdate {
    private val VERSION = Regex("^\\d{1,4}\\.\\d{1,4}\\.\\d{1,4}$")
    private const val RELEASE_DOWNLOAD = "https://github.com/lzyxion/aynx/releases/download"
    private const val GITHUB = "github.com"
    private const val GITHUB_CONTENT = ".githubusercontent.com"

    const val MAX_REDIRECTS = 5
    const val MAX_BYTES = 200L * 1024 * 1024
    /** 진행 알림을 이만큼에 한 번만 보낸다. */
    const val PROGRESS_EVERY_MS = 250L

    enum class Phase(val wire: String) { IDLE("idle"), DOWNLOADING("downloading"), INSTALLING("installing"), FAILED("failed") }

    /** 페이지가 문구를 고른다. 낱말을 늘리면 프런트 `app-update.ts` 의 표도 함께. */
    enum class Reason(val wire: String) {
        NETWORK("network"),
        NOT_FOUND("notfound"),
        VERIFY("verify"),
        INSTALL("install"),
        CANCELED("canceled"),
    }

    data class Status(
        val phase: Phase,
        val version: String?,
        val received: Long,
        val total: Long?,
        val reason: Reason?,
    ) {
        companion object {
            val IDLE = Status(Phase.IDLE, null, 0, null, null)
        }
    }

    /** `x.y.z`(마디 1~4자리)만. 아니면 `null`. */
    fun parse(version: String?): IntArray? {
        if (version == null || !VERSION.matches(version)) return null
        return version.split('.').map { it.toInt() }.toIntArray()
    }

    /** [candidate] 가 [current] 보다 높은가. 어느 쪽이든 못 읽으면 거짓. */
    fun isNewer(candidate: String?, current: String?): Boolean {
        val a = parse(candidate) ?: return false
        val b = parse(current) ?: return false
        for (i in 0 until 3) if (a[i] != b[i]) return a[i] > b[i]
        return false
    }

    /** 릴리스 워크플로(`.github/workflows/release.yml`)가 올리는 이름과 같다. 못 읽는 버전이면 `null`. */
    fun apkUrl(version: String): String? {
        if (parse(version) == null) return null
        return "$RELEASE_DOWNLOAD/v$version/Aynx_${version}_android.apk"
    }

    /** 따라가도 되는 주소인가. https · 기본 포트 · 사용자 정보 없음 · `github.com` 또는 `*.githubusercontent.com`. */
    fun hostAllowed(url: String): Boolean {
        val uri = parseUri(url) ?: return false
        if (uri.scheme?.lowercase(Locale.ROOT) != "https" || uri.rawUserInfo != null) return false
        if (uri.port != -1 && uri.port != 443) return false
        val host = uri.host?.lowercase(Locale.ROOT) ?: return false
        return host == GITHUB || (host.endsWith(GITHUB_CONTENT) && host.length > GITHUB_CONTENT.length)
    }

    /** 리다이렉트의 `Location` 을 [from] 에 맞춰 푼 주소. 못 풀면 `null`. 따라가도 되는지는 따로 본다. */
    fun resolve(from: String, location: String?): String? {
        if (location.isNullOrBlank()) return null
        val base = parseUri(from) ?: return null
        return try {
            base.resolve(location.trim()).toString()
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    /** 리다이렉트를 풀고, 따라가도 되면 그 주소. 아니면 `null`. */
    fun nextUrl(from: String, location: String?): String? = resolve(from, location)?.takeIf { hostAllowed(it) }

    /**
     * 설치로 넘겨도 되는가. 서명은 인증서 바이트(16진 글자)의 집합으로 견준다. 키를 바꾼(회전한) APK 는 받지 않는다.
     * [archivePackage] 가 `null` 이면 APK 를 읽지 못한 것이다.
     */
    fun verify(
        archivePackage: String?,
        archiveVersionName: String?,
        archiveVersionCode: Long,
        archiveSigners: Set<String>,
        ownPackage: String,
        wantVersion: String,
        ownVersionCode: Long,
        ownSigners: Set<String>,
    ): Boolean =
        archivePackage == ownPackage &&
            archiveVersionName == wantVersion &&
            archiveVersionCode > ownVersionCode &&
            archiveSigners.isNotEmpty() &&
            archiveSigners == ownSigners

    private fun parseUri(text: String): URI? = try {
        URI(text)
    } catch (_: URISyntaxException) {
        null
    }
}

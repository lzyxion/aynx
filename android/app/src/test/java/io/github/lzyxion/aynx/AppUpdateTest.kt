package io.github.lzyxion.aynx

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdateTest {
    @Test
    fun parsesOnlyPlainVersions() {
        assertArrayEquals(intArrayOf(0, 1, 16), AppUpdate.parse("0.1.16"))
        assertArrayEquals(intArrayOf(1234, 0, 9), AppUpdate.parse("1234.0.9"))
        for (bad in listOf(null, "", "0.1", "0.1.16.1", "v0.1.16", "0.1.16-rc.1", " 0.1.16", "0.1.16 ", "12345.0.0", "0.1.a", "../0.1.16", "0.1.16/x")) {
            assertNull(bad, AppUpdate.parse(bad))
        }
    }

    @Test
    fun comparesNumerically() {
        assertTrue(AppUpdate.isNewer("0.1.16", "0.1.15"))
        assertTrue(AppUpdate.isNewer("0.1.100", "0.1.99"))
        assertTrue(AppUpdate.isNewer("0.2.0", "0.1.99"))
        assertTrue(AppUpdate.isNewer("1.0.0", "0.9.9"))
        assertFalse(AppUpdate.isNewer("0.1.15", "0.1.15"))
        assertFalse(AppUpdate.isNewer("0.1.14", "0.1.15"))
        assertFalse(AppUpdate.isNewer("0.1.16-rc", "0.1.15"))
        assertFalse(AppUpdate.isNewer("0.1.16", "nope"))
    }

    @Test
    fun buildsTheReleaseAddressFromTheNumberOnly() {
        assertEquals(
            "https://github.com/lzyxion/aynx/releases/download/v0.1.16/Aynx_0.1.16_android.apk",
            AppUpdate.apkUrl("0.1.16"),
        )
        assertNull(AppUpdate.apkUrl("0.1.16/../../evil"))
        assertNull(AppUpdate.apkUrl("https://evil.example/x.apk"))
    }

    @Test
    fun followsOnlyGithubHttps() {
        assertTrue(AppUpdate.hostAllowed("https://github.com/lzyxion/aynx/releases/download/v0.1.16/a.apk"))
        assertTrue(AppUpdate.hostAllowed("https://objects.githubusercontent.com/x?sig=1"))
        assertTrue(AppUpdate.hostAllowed("https://release-assets.githubusercontent.com:443/x"))
        assertFalse(AppUpdate.hostAllowed("http://github.com/x"))
        assertFalse(AppUpdate.hostAllowed("https://github.com.evil.example/x"))
        assertFalse(AppUpdate.hostAllowed("https://evilgithubusercontent.com/x"))
        assertFalse(AppUpdate.hostAllowed("https://.githubusercontent.com/x"))
        assertFalse(AppUpdate.hostAllowed("https://githubusercontent.com/x"))
        assertFalse(AppUpdate.hostAllowed("https://user@github.com/x"))
        assertFalse(AppUpdate.hostAllowed("https://github.com:8443/x"))
        assertFalse(AppUpdate.hostAllowed("ftp://github.com/x"))
        assertFalse(AppUpdate.hostAllowed("not a url"))
    }

    @Test
    fun resolvesRedirects() {
        val from = "https://github.com/lzyxion/aynx/releases/download/v0.1.16/Aynx_0.1.16_android.apk"
        assertEquals(
            "https://objects.githubusercontent.com/a/b?x=1",
            AppUpdate.nextUrl(from, "https://objects.githubusercontent.com/a/b?x=1"),
        )
        assertEquals("https://github.com/other/path", AppUpdate.nextUrl(from, "/other/path"))
        assertNull(AppUpdate.nextUrl(from, "https://evil.example/x.apk"))
        assertNull(AppUpdate.nextUrl(from, "http://objects.githubusercontent.com/a"))
        assertNull(AppUpdate.nextUrl(from, null))
        assertNull(AppUpdate.nextUrl(from, "  "))
        assertNull(AppUpdate.nextUrl(from, "https://exa mple.com/"))
    }

    @Test
    fun verifiesPackageVersionAndSigner() {
        val mine = setOf("aa11")
        fun check(
            pkg: String? = "io.github.lzyxion.aynx",
            name: String? = "0.1.16",
            code: Long = 116,
            signers: Set<String> = mine,
        ) = AppUpdate.verify(pkg, name, code, signers, "io.github.lzyxion.aynx", "0.1.16", 115, mine)
        assertTrue(check())
        assertFalse(check(pkg = null))
        assertFalse(check(pkg = "io.github.lzyxion.aynx.dev"))
        assertFalse(check(name = "0.1.17"))
        assertFalse(check(code = 115))
        assertFalse(check(signers = setOf("bb22")))
        assertFalse(check(signers = setOf("aa11", "bb22")))
        assertFalse(AppUpdate.verify("io.github.lzyxion.aynx", "0.1.16", 116, emptySet(), "io.github.lzyxion.aynx", "0.1.16", 115, emptySet()))
    }

    @Test
    fun bridgeMessages() {
        assertEquals(Bridge.In.UpdateStart("0.1.16"), Bridge.parse("""{"t":"update-start","version":"0.1.16"}"""))
        assertNull(Bridge.parse("""{"t":"update-start","version":"0.1.16-rc"}"""))
        assertNull(Bridge.parse("""{"t":"update-start","version":"https://evil.example/a.apk"}"""))
        assertNull(Bridge.parse("""{"t":"update-start","version":16}"""))
        assertNull(Bridge.parse("""{"t":"update-start"}"""))
        assertEquals(Bridge.In.UpdateCancel, Bridge.parse("""{"t":"update-cancel"}"""))
        assertEquals(Bridge.In.UpdatePeek(7), Bridge.parse("""{"t":"update-peek","id":7}"""))
        assertNull(Bridge.parse("""{"t":"update-peek"}"""))

        val idle = JSONObject(Bridge.update(AppUpdate.Status.IDLE))
        assertEquals("update", idle.getString("t"))
        assertFalse(idle.has("id"))
        assertEquals("idle", idle.getString("phase"))
        assertTrue(idle.isNull("version") && idle.isNull("total") && idle.isNull("reason"))

        val going = JSONObject(Bridge.update(AppUpdate.Status(AppUpdate.Phase.DOWNLOADING, "0.1.16", 1000, 31_000_000, null), 3))
        assertEquals(3L, going.getLong("id"))
        assertEquals("downloading", going.getString("phase"))
        assertEquals("0.1.16", going.getString("version"))
        assertEquals(1000L, going.getLong("received"))
        assertEquals(31_000_000L, going.getLong("total"))

        val failed = JSONObject(Bridge.update(AppUpdate.Status(AppUpdate.Phase.FAILED, "0.1.16", 0, null, AppUpdate.Reason.NOT_FOUND)))
        assertEquals("notfound", failed.getString("reason"))
    }
}

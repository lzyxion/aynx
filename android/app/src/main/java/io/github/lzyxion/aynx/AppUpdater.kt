package io.github.lzyxion.aynx

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.IntentCompat
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * 다리의 `update-*` 를 맡는다. 사람이 [업데이트]를 누를 때만 시작한다(앱이 스스로 버전을 확인하러 나가거나 미리 받지 않는다).
 * GitHub Release 에서 이 앱의 APK 를 받아 [AppUpdate.verify] 를 지난 것만 `PackageInstaller` 세션으로 설치한다.
 *
 * - 상태 · 콜백은 주 스레드에서만 만진다. 받기 · 확인 · 세션 쓰기는 일마다 띄운 스레드에서 하고, 결과는 [Job] 이 지금 것일 때만 반영한다.
 * - 파일은 `cache/update/` 에만 둔다. 시작할 때 비우고, 일마다 제 파일을 쓰고 설치에 넘긴 뒤 · 실패 · 취소 뒤에 그 파일을 지운다
 *   (취소한 일이 늦게 끝나도 다음 일의 파일을 지우지 않게).
 * - Android 의 확인 창(`STATUS_PENDING_USER_ACTION`)은 화면에 있을 때만 띄우고, 아니면 쥐었다가 앱으로 돌아올 때 띄운다.
 * - 설치가 끝나면 Android 가 이 프로세스를 끝낸다. 백그라운드 유지 서비스는 Activity 가 화면을 떠날 때만 서니 다시 세우지 않는다.
 * - 시험 문([testBase])은 디버그 빌드에서만 읽는다. 릴리스 빌드는 GitHub 주소 밖으로 나가지 않는다.
 */
object AppUpdater {
    private const val DIR = "update"
    private const val ACTION_STATUS = "io.github.lzyxion.aynx.action.UPDATE_STATUS"

    private class Job(val version: String, val n: Int) {
        @Volatile var canceled = false
        @Volatile var conn: HttpURLConnection? = null
        @Volatile var sessionId = -1
        /** 일 스레드 전용 */
        var progressAt = 0L
    }

    private val main = Handler(Looper.getMainLooper())
    private var status = AppUpdate.Status.IDLE
    private var job: Job? = null
    private var heldConfirm: Intent? = null
    private var jobs = 0

    /** 상태가 바뀌면 부른다. Activity 가 걸고 `onDestroy` 에서 걷는다. */
    var onStatus: ((AppUpdate.Status) -> Unit)? = null

    /** 확인 창을 띄웠으면 `true`. 아니면 [takeConfirm] 까지 쥔다. */
    var onConfirm: ((Intent) -> Boolean)? = null

    /** 디버그 빌드만의 시험 문(`-Paynx.updateTestBase` · android/README.md). 받는 곳을 그 루프백 주소로 바꾼다. */
    private val testBase: String = if (BuildConfig.DEBUG) BuildConfig.UPDATE_TEST_BASE else ""

    /** 디버그 빌드(`.dev`)는 릴리스 APK 로 덮을 수 없다. 시험 문이 있으면 다른 디버그 APK 로 덮는다. */
    val canSelfUpdate: Boolean get() = !BuildConfig.DEBUG || testBase.isNotEmpty()

    private fun urlFor(version: String): String? =
        if (testBase.isEmpty()) AppUpdate.apkUrl(version)
        else AppUpdate.parse(version)?.let { "$testBase/v$version/Aynx_${version}_android.apk" }

    private fun allowed(url: String): Boolean = AppUpdate.hostAllowed(url) || (testBase.isNotEmpty() && url.startsWith("$testBase/"))

    fun status(): AppUpdate.Status = status

    fun takeConfirm(): Intent? = heldConfirm.also { heldConfirm = null }

    fun start(context: Context, version: String) {
        if (!canSelfUpdate) return
        if (status.phase == AppUpdate.Phase.DOWNLOADING || status.phase == AppUpdate.Phase.INSTALLING) return
        if (!AppUpdate.isNewer(version, BuildConfig.VERSION_NAME)) return
        val url = urlFor(version) ?: return
        val app = context.applicationContext
        val j = Job(version, ++jobs)
        job = j
        heldConfirm = null
        set(AppUpdate.Status(AppUpdate.Phase.DOWNLOADING, version, 0, null, null))
        thread(name = "aynx-update", isDaemon = true) { work(app, j, url) }
    }

    fun cancel() {
        val j = job ?: return
        if (status.phase != AppUpdate.Phase.DOWNLOADING) return
        j.canceled = true
        job = null
        // disconnect 는 소켓을 닫으니 주 스레드에서 부르지 않는다
        thread(isDaemon = true) { j.conn?.disconnect() }
        set(AppUpdate.Status.IDLE)
    }

    /** [AppUpdateReceiver] 가 주 스레드에서 부른다. */
    internal fun onInstallStatus(intent: Intent) {
        val j = job ?: return
        if (status.phase != AppUpdate.Phase.INSTALLING) return
        if (intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1) != j.sessionId) return
        when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val confirm = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)
                    ?: return finish(j, AppUpdate.Reason.INSTALL)
                if (onConfirm?.invoke(confirm) != true) heldConfirm = confirm
            }
            PackageInstaller.STATUS_SUCCESS -> {
                job = null
                set(AppUpdate.Status.IDLE)
            }
            PackageInstaller.STATUS_FAILURE_ABORTED -> finish(j, AppUpdate.Reason.CANCELED)
            else -> finish(j, AppUpdate.Reason.INSTALL)
        }
    }

    private fun set(next: AppUpdate.Status) {
        status = next
        onStatus?.invoke(next)
    }

    private fun finish(j: Job, reason: AppUpdate.Reason) {
        if (job !== j) return
        job = null
        heldConfirm = null
        set(AppUpdate.Status(AppUpdate.Phase.FAILED, j.version, 0, null, reason))
    }

    // ── 일 스레드 ──

    private fun work(app: Context, j: Job, url: String) {
        val dir = File(app.cacheDir, DIR)
        dir.listFiles()?.forEach { it.delete() }
        val file = File(dir, "Aynx_${j.version}_${j.n}.apk")
        val reason = try {
            dir.mkdirs()
            download(j, url, file)
        } catch (_: IOException) {
            AppUpdate.Reason.NETWORK
        } catch (_: RuntimeException) {
            AppUpdate.Reason.NETWORK
        } ?: if (j.canceled) null else try {
            checkArchive(app, j.version, file)
        } catch (_: Exception) {
            AppUpdate.Reason.VERIFY
        }
        if (j.canceled) {
            file.delete()
            return
        }
        if (reason != null) {
            file.delete()
            main.post { finish(j, reason) }
            return
        }
        main.post {
            if (job === j) set(AppUpdate.Status(AppUpdate.Phase.INSTALLING, j.version, status.received, status.total, null))
        }
        val installed = try {
            install(app, j, file)
        } catch (_: Exception) {
            false
        } finally {
            file.delete()
        }
        if (!installed) main.post { finish(j, AppUpdate.Reason.INSTALL) }
    }

    /** 실패면 그 이유, 다 받았거나 취소됐으면 `null`. */
    private fun download(j: Job, first: String, file: File): AppUpdate.Reason? {
        var url = first
        var hops = 0
        while (true) {
            if (j.canceled) return null
            if (!allowed(url)) return AppUpdate.Reason.NETWORK
            val conn = URL(url).openConnection() as HttpURLConnection
            j.conn = conn
            try {
                conn.instanceFollowRedirects = false
                conn.connectTimeout = 15_000
                conn.readTimeout = 30_000
                conn.setRequestProperty("User-Agent", "AynxAndroid/${BuildConfig.VERSION_NAME}")
                conn.setRequestProperty("Accept", "application/octet-stream")
                val code = conn.responseCode
                when {
                    code in 300..399 -> {
                        if (++hops > AppUpdate.MAX_REDIRECTS) return AppUpdate.Reason.NETWORK
                        url = AppUpdate.resolve(url, conn.getHeaderField("Location"))?.takeIf(::allowed) ?: return AppUpdate.Reason.NETWORK
                        continue
                    }
                    code == 404 -> return AppUpdate.Reason.NOT_FOUND
                    code != 200 -> return AppUpdate.Reason.NETWORK
                }
                val length = conn.contentLengthLong.takeIf { it >= 0 }
                if (length != null && length > AppUpdate.MAX_BYTES) return AppUpdate.Reason.VERIFY
                var got = 0L
                conn.inputStream.use { input ->
                    file.outputStream().use { out ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            if (j.canceled) return null
                            val n = input.read(buf)
                            if (n < 0) break
                            got += n
                            if (got > AppUpdate.MAX_BYTES) return AppUpdate.Reason.VERIFY
                            out.write(buf, 0, n)
                            progress(j, got, length)
                        }
                    }
                }
                if (length != null && got != length) return AppUpdate.Reason.NETWORK
                progress(j, got, length, force = true)
                return null
            } finally {
                conn.disconnect()
                j.conn = null
            }
        }
    }

    private fun progress(j: Job, received: Long, total: Long?, force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && now - j.progressAt < AppUpdate.PROGRESS_EVERY_MS) return
        j.progressAt = now
        main.post {
            if (job === j && status.phase == AppUpdate.Phase.DOWNLOADING) {
                set(AppUpdate.Status(AppUpdate.Phase.DOWNLOADING, j.version, received, total, null))
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun checkArchive(app: Context, version: String, file: File): AppUpdate.Reason? {
        val pm = app.packageManager
        val flags = PackageManager.GET_SIGNING_CERTIFICATES
        val archive: PackageInfo? = if (Build.VERSION.SDK_INT >= 33) {
            pm.getPackageArchiveInfo(file.path, PackageManager.PackageInfoFlags.of(flags.toLong()))
        } else {
            pm.getPackageArchiveInfo(file.path, flags)
        }
        val own = if (Build.VERSION.SDK_INT >= 33) {
            pm.getPackageInfo(app.packageName, PackageManager.PackageInfoFlags.of(flags.toLong()))
        } else {
            pm.getPackageInfo(app.packageName, flags)
        }
        val ok = AppUpdate.verify(
            archivePackage = archive?.packageName,
            archiveVersionName = archive?.versionName,
            archiveVersionCode = archive?.longVersionCode ?: -1,
            archiveSigners = signers(archive),
            ownPackage = app.packageName,
            wantVersion = version,
            ownVersionCode = own.longVersionCode,
            ownSigners = signers(own),
        )
        return if (ok) null else AppUpdate.Reason.VERIFY
    }

    private fun signers(info: PackageInfo?): Set<String> {
        val s = info?.signingInfo ?: return emptySet()
        val certs = s.apkContentsSigners ?: return emptySet()
        return certs.map { it.toCharsString() }.toSet()
    }

    /** 세션에 넘겼으면 `true`. 결과는 [AppUpdateReceiver] 로 온다. */
    private fun install(app: Context, j: Job, file: File): Boolean {
        if (j.canceled) return false
        val installer = app.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(app.packageName)
            setSize(file.length())
            if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        val id = installer.createSession(params)
        try {
            installer.openSession(id).use { session ->
                session.openWrite("base.apk", 0, file.length()).use { out ->
                    file.inputStream().use { it.copyTo(out) }
                    session.fsync(out)
                }
                // targetSdk 35+ 는 가변 PendingIntent 가 아니면 commit 이 던진다. 받는 쪽은 이 앱의 내보내지 않은 리시버다.
                val result = Intent(app, AppUpdateReceiver::class.java).setAction(ACTION_STATUS).setPackage(app.packageName)
                val pending = PendingIntent.getBroadcast(
                    app,
                    id,
                    result,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
                )
                j.sessionId = id
                session.commit(pending.intentSender)
            }
            return true
        } catch (e: Exception) {
            try {
                installer.abandonSession(id)
            } catch (_: Exception) {
            }
            throw e
        }
    }
}

/** 설치 세션의 결과만 받는다(내보내지 않음 · 이 앱의 PendingIntent 로만 온다). */
class AppUpdateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        AppUpdater.onInstallStatus(intent)
    }
}

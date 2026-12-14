package io.github.lzyxion.aynx

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.webkit.CookieManager
import android.webkit.WebSettings
import java.net.HttpURLConnection
import java.net.URL

/**
 * [KeepAliveService] 가 떠 있는 동안 관문의 알림 길(`GET /remote/alerts`)을 읽어 폰 알림으로 띄우고, 상시 알림의 AI 타일 수를 넘긴다.
 * 받기만 하는 길이다.
 *
 * 지켜야 할 것
 * - 기기 쿠키는 `CookieManager` 가 그 출처에 준 값을 이 요청의 `Cookie` 머리에만 붙인다. 저장 · 기록 · 로그에 내지 않는다.
 * - 조용히 죽은 연결은 읽기가 영영 기다린다. 깨우는 알람([tick])이 마지막 수신을 보고 끊어 다시 붙게 한다(`Thread.sleep` 은 자는 동안 멈춘다).
 * - `401` · `404` 면 이 서비스가 떠 있는 동안 다시 시도하지 않는다([refused]).
 * - 연결 하나에 스레드 하나. 끊을 때는 `disconnect()` + `interrupt()` 둘 다 한다(어느 쪽에서 막혀 있을지 모른다).
 */
object AlertStream {
    const val ACTION_TICK = "io.github.lzyxion.aynx.action.ALERTS_TICK"

    private const val TICK_MS = 10 * 60_000L
    /** 관문 ping(5분)을 두 번 놓친 만큼. 이보다 조용하면 죽은 연결로 본다. */
    private const val QUIET_MS = 12 * 60_000L
    private const val RECEIVE_LOCK_MS = 10_000L
    private const val RECONNECT_LOCK_MS = 30_000L
    private const val BACKOFF_MIN_MS = 3_000L
    private const val BACKOFF_MAX_MS = 60_000L

    @Volatile private var worker: Thread? = null
    @Volatile private var conn: HttpURLConnection? = null
    @Volatile private var lastSeen = 0L

    /** 이번 서비스에서 관문이 `401` · `404` 로 거절했다. 주 스레드에서만 읽고 쓴다. */
    var refused = false
        private set

    /** 거절되면 주 스레드에서 부른다. */
    var onRefused: (() -> Unit)? = null

    /** 서비스가 뜬 뒤 아직 인사를 못 받았다. 첫 인사에서 앱이 화면에 있던 동안의 알림을 건너뛴다([AlertFeed.Cursor.hello]). */
    @Volatile private var fresh = true

    /** 프로세스가 사는 동안 이어 간다(서비스를 다시 띄워도 같은 번호를 두 번 띄우지 않게). */
    private val cursor = AlertFeed.Cursor()
    private val main = Handler(Looper.getMainLooper())

    fun start(context: Context) {
        if (worker != null) return
        val app = context.applicationContext
        val origin = Prefs(app).address ?: return
        refused = false
        fresh = true
        lastSeen = SystemClock.elapsedRealtime()
        val t = Thread({ loop(app, origin) }, "aynx-alerts")
        worker = t
        t.start()
        arm(app)
    }

    /** 주 스레드에서 부른다. */
    fun stop(context: Context) {
        context.applicationContext.getSystemService(AlarmManager::class.java)?.cancel(tickIntent(context.applicationContext))
        KeepAliveService.setActivity(context, 0, 0, 0)
        val t = worker ?: return
        worker = null
        conn?.disconnect()
        t.interrupt()
    }

    /** 서비스가 알람 action 을 받아 부른다. 잠든 폰을 깨운 자리라 다시 붙는 동안 잠금을 잠깐 쥔다. */
    fun tick(context: Context) {
        val app = context.applicationContext
        val t = worker ?: return
        arm(app)
        if (SystemClock.elapsedRealtime() - lastSeen <= QUIET_MS) return
        app.getSystemService(PowerManager::class.java)
            ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "aynx:alerts-reconnect")
            ?.acquire(RECONNECT_LOCK_MS)
        lastSeen = SystemClock.elapsedRealtime()
        conn?.disconnect()
        t.interrupt()
    }

    private fun tickIntent(context: Context): PendingIntent = PendingIntent.getService(
        context,
        2,
        Intent(context, KeepAliveService::class.java).setAction(ACTION_TICK),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun arm(context: Context) {
        context.getSystemService(AlarmManager::class.java)
            ?.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + TICK_MS, tickIntent(context))
    }

    private fun current() = worker === Thread.currentThread()

    private fun loop(context: Context, origin: String) {
        val me = Thread.currentThread()
        var backoff = BACKOFF_MIN_MS
        while (current()) {
            when (connectOnce(context, origin)) {
                Outcome.REFUSED -> {
                    main.post {
                        if (worker !== me) return@post
                        refused = true
                        stop(context)
                        onRefused?.invoke()
                    }
                    return
                }
                Outcome.GREETED -> backoff = BACKOFF_MIN_MS
                Outcome.FAILED -> {}
            }
            // interrupt 로 깨어난 표시를 지운다. 남기면 다음 연결이 곧바로 실패한다.
            Thread.interrupted()
            if (!current()) return
            try {
                Thread.sleep(backoff)
            } catch (_: InterruptedException) {
                if (!current()) return
            }
            backoff = minOf(backoff * 2, BACKOFF_MAX_MS)
        }
    }

    private enum class Outcome { REFUSED, GREETED, FAILED }

    private fun connectOnce(context: Context, origin: String): Outcome {
        val cookie = try {
            CookieManager.getInstance().getCookie(origin)
        } catch (_: Exception) {
            null
        }
        // 쿠키가 없으면 페어링되지 않은 기기다. 관문도 401 로 답한다.
        if (cookie.isNullOrEmpty()) return Outcome.REFUSED
        var greeted = false
        var c: HttpURLConnection? = null
        try {
            val query = synchronized(cursor) {
                cursor.reset()
                cursor.query()
            }
            c = URL("$origin/remote/alerts$query").openConnection() as HttpURLConnection
            c.connectTimeout = 15_000
            c.readTimeout = 0
            c.instanceFollowRedirects = false
            c.useCaches = false
            c.setRequestProperty("Cookie", cookie)
            c.setRequestProperty("User-Agent", userAgent(context))
            c.setRequestProperty("Accept", "text/event-stream")
            conn = c
            if (!current()) return Outcome.FAILED
            val code = c.responseCode
            if (code == 401 || code == 404) return Outcome.REFUSED
            if (code != 200) return Outcome.FAILED
            val feed = AlertFeed()
            c.inputStream.bufferedReader(Charsets.UTF_8).use { r ->
                while (current()) {
                    val line = r.readLine() ?: break
                    lastSeen = SystemClock.elapsedRealtime()
                    when (val ev = feed.line(line)) {
                        is AlertFeed.Event.Hello -> {
                            synchronized(cursor) { cursor.hello(ev.epoch, ev.last, fresh) }
                            fresh = false
                            greeted = true
                        }
                        is AlertFeed.Event.Alert -> if (synchronized(cursor) { cursor.accept(ev.id) }) show(context, ev)
                        is AlertFeed.Event.Status -> activity(context, ev.running, ev.waiting, ev.finished)
                        AlertFeed.Event.StatusUnknown -> activity(context, 0, 0, 0)
                        null -> {}
                    }
                }
            }
        } catch (_: Exception) {
            // 끊김 · 시간 초과 · interrupt. 밖에서 쉬었다 다시 붙는다.
        } finally {
            c?.disconnect()
            if (conn === c) conn = null
            // 끊긴 동안의 수는 모른다. 다시 붙으면 hello 뒤에 새 수가 온다.
            activity(context, 0, 0, 0)
        }
        return if (greeted) Outcome.GREETED else Outcome.FAILED
    }

    /** 읽는 스레드에서 부른다. 내린 뒤 늦게 닿은 수가 다음 서비스의 알림에 남지 않게 지금 연결의 것만 넘긴다. */
    private fun activity(context: Context, running: Int, waiting: Int, finished: Int) {
        val me = Thread.currentThread()
        main.post { if (worker === me) KeepAliveService.setActivity(context, running, waiting, finished) }
    }

    private fun show(context: Context, alert: AlertFeed.Event.Alert) {
        val lock = context.getSystemService(PowerManager::class.java)
            ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "aynx:alerts")
            ?.apply { acquire(RECEIVE_LOCK_MS) }
        try {
            Notices.post(context, alert.title, alert.body, Bridge.Open.of(alert.stream, alert.chat, alert.kind == "plan"))
        } finally {
            if (lock?.isHeld == true) lock.release()
        }
    }

    @Volatile private var agent: String? = null

    /** WebView 가 쓰는 것과 같은 글(`MainActivity.createWebView` 가 기본값에 앱 표식을 붙인다). */
    private fun userAgent(context: Context): String = agent ?: run {
        val base = try {
            WebSettings.getDefaultUserAgent(context)
        } catch (_: Exception) {
            System.getProperty("http.agent").orEmpty()
        }
        "$base AynxAndroid/${BuildConfig.VERSION_NAME}".trim().also { agent = it }
    }
}

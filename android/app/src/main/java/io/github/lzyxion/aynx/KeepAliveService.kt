package io.github.lzyxion.aynx

import android.app.AlarmManager
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * 원격 창이 열린 채 화면을 떠났을 때 프로세스를 살려 두는 포그라운드 서비스. 하는 일은 지속 알림뿐이고,
 * 그 글에 페이지가 알린 AI 타일 수([setActivity])를 붙인다. WebView 의 소켓과 JS 는 Activity 쪽에서 그대로 돈다(푸시 서버 없음).
 * 서비스가 떠 있어도 가려진 WebView 는 몇 분 안에 멈춘다. 그 뒤로는 수가 오지 않으니 낡은 수는 걷는다([armStale]).
 *
 * 내리기는 늘 [ACTION_STOP] 을 `startService` 로 보낸다. `startForegroundService` 직후 `stopService` 를 부르면
 * `startForeground` 를 부르기 전에 서비스가 멈춰 앱이 죽는 기기가 있다. 명령은 차례대로 오니 시작이 먼저 끝난다.
 */
class KeepAliveService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> stop()
            ACTION_DISCONNECT -> {
                stop()
                setActivity(this, 0, 0)
                onDisconnect?.invoke()
            }
            else -> if (!enterForeground()) stop()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        shown = false
        disarmStale(this)
        super.onDestroy()
    }

    private fun enterForeground(): Boolean {
        Notices.ensureChannels(this)
        // specialUse 는 API 34 부터다. 그 아래는 종류 없이(0) 띄운다.
        val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
        val fresh = !shown
        if (fresh) {
            since = System.currentTimeMillis()
            stale = false
        }
        return try {
            ServiceCompat.startForeground(this, Notices.ID_KEEP_ALIVE, notification(this), type)
            shown = true
            if (fresh) armStale(this)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun stop() {
        shown = false
        disarmStale(this)
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    companion object {
        private const val ACTION_STOP = "io.github.lzyxion.aynx.action.KEEP_ALIVE_STOP"
        private const val ACTION_DISCONNECT = "io.github.lzyxion.aynx.action.KEEP_ALIVE_DISCONNECT"

        /** [연결 끊기]를 받으면 부른다. Activity 가 걸고 `onDestroy` 에서 걷는다. */
        var onDisconnect: (() -> Unit)? = null

        /**
         * 페이지가 수를 마지막으로 알린 뒤 조용하면 수를 걷는 시한. 부정확 알람은 시한의 1.75배까지 늦게 온다.
         * 그 끝(4분 49초)이 가려진 WebView 가 멈추는 때(길어야 5분) 안에 들게 잡은 값이다.
         */
        private const val STALE_AFTER_MS = 165_000L

        // 아래는 주 스레드에서만 만진다(다리 콜백 · 서비스 콜백 · 알람 콜백).
        private var running = 0
        private var waiting = 0
        /** 포그라운드 알림이 떠 있다. 내린 뒤에 다시 띄우면 지울 주인이 없는 알림이 남는다. */
        private var shown = false
        /** 알림의 시각. 다시 지을 때마다 지금으로 두면 수가 바뀔 때마다 새 알림처럼 목록 위로 올라온다. */
        private var since = 0L
        /** 수가 낡았다. 알림에는 제목만 남긴다. */
        private var stale = false
        private var staleAlarm: AlarmManager.OnAlarmListener? = null

        /** 떠 있으면 같은 id 로 다시 띄워 글만 바꾸고, 아니면 값만 쥐었다가 다음에 뜰 때 쓴다. */
        fun setActivity(context: Context, running: Int, waiting: Int) {
            if (running == this.running && waiting == this.waiting) return
            this.running = running
            this.waiting = waiting
            if (!shown) return
            stale = false
            armStale(context)
            repost(context)
        }

        private fun repost(context: Context) {
            if (!Notices.canPost(context)) return
            try {
                NotificationManagerCompat.from(context).notify(Notices.ID_KEEP_ALIVE, notification(context))
            } catch (_: SecurityException) {
                // 확인과 알림 사이에 권한이 걷혔다
            }
        }

        /** 깨우지 않는 알람이라 기기가 자는 동안 지난 시한은 깨어날 때 온다(`Handler` 의 시계는 자는 동안 멈춘다). */
        private fun armStale(context: Context) {
            val app = context.applicationContext
            val alarms = app.getSystemService(AlarmManager::class.java) ?: return
            staleAlarm?.let(alarms::cancel)
            val listener = object : AlarmManager.OnAlarmListener {
                override fun onAlarm() {
                    // 걷은 직후에 이미 떠난 알람이 올 수 있다
                    if (staleAlarm !== this) return
                    staleAlarm = null
                    if (shown) {
                        stale = true
                        repost(app)
                    }
                }
            }
            staleAlarm = listener
            alarms.set(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + STALE_AFTER_MS, "aynx.keepAliveStale", listener, null)
        }

        private fun disarmStale(context: Context) {
            val listener = staleAlarm ?: return
            staleAlarm = null
            context.applicationContext.getSystemService(AlarmManager::class.java)?.cancel(listener)
        }

        private fun notification(context: Context): Notification {
            val disconnect = PendingIntent.getService(
                context,
                1,
                Intent(context, KeepAliveService::class.java).setAction(ACTION_DISCONNECT),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val summary = if (stale) null else listOfNotNull(
                if (running > 0) context.resources.getQuantityString(R.plurals.keep_alive_running, running, running) else null,
                if (waiting > 0) context.resources.getQuantityString(R.plurals.keep_alive_waiting, waiting, waiting) else null,
            ).joinToString(" · ").ifEmpty { null }
            return NotificationCompat.Builder(context, Notices.CHANNEL_CONNECTION)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(context.getString(R.string.keep_alive_title))
                .setContentText(summary)
                .setContentIntent(Notices.openApp(context))
                .setWhen(since)
                .setOngoing(true)
                .setSilent(true)
                .setOnlyAlertOnce(true)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .addAction(0, context.getString(R.string.keep_alive_disconnect), disconnect)
                .build()
        }

        /** 거절되면(`ForegroundServiceStartNotAllowedException` 등) `false`. */
        fun start(context: Context): Boolean = try {
            ContextCompat.startForegroundService(context, Intent(context, KeepAliveService::class.java))
            true
        } catch (_: Exception) {
            false
        }

        fun stop(context: Context) {
            try {
                context.startService(Intent(context, KeepAliveService::class.java).setAction(ACTION_STOP))
            } catch (_: Exception) {
                context.stopService(Intent(context, KeepAliveService::class.java))
            }
        }
    }
}

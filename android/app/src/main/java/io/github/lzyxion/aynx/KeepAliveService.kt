package io.github.lzyxion.aynx

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * 관문 페이지가 열린 채 화면을 떠났을 때 프로세스를 살려 두는 포그라운드 서비스. 떠 있는 동안 관문의 알림 길을 읽고([AlertStream]),
 * 지속 알림에 그 길이 알린 AI 타일 수([setActivity])를 붙이고, 가장 급한 수 하나는 상태 표시줄 칩([StatusChip])에 올린다. WebView 의 소켓과 JS 는 Activity 쪽에서 그대로 돈다.
 * 알림 길은 원격 창이 잠겨도 이어 간다(잠긴 기기에도 알림이 간다 · docs/invariants.md 전문 13).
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
                onDisconnect?.invoke()
            }
            // 내린 뒤에 늦게 온 알람이면 아무것도 띄우지 않는다
            AlertStream.ACTION_TICK -> if (shown) AlertStream.tick(this) else stopSelf(startId)
            else -> if (enterForeground()) AlertStream.start(this) else stop()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        shown = false
        AlertStream.stop(this)
        super.onDestroy()
    }

    private fun enterForeground(): Boolean {
        Notices.ensureChannels(this)
        // specialUse 는 API 34 부터다. 그 아래는 종류 없이(0) 띄운다.
        val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
        if (!shown) since = System.currentTimeMillis()
        return try {
            ServiceCompat.startForeground(this, Notices.ID_KEEP_ALIVE, notification(this), type)
            shown = true
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun stop() {
        shown = false
        AlertStream.stop(this)
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    companion object {
        private const val ACTION_STOP = "io.github.lzyxion.aynx.action.KEEP_ALIVE_STOP"
        private const val ACTION_DISCONNECT = "io.github.lzyxion.aynx.action.KEEP_ALIVE_DISCONNECT"

        /** [연결 끊기]를 받으면 부른다. Activity 가 걸고 `onDestroy` 에서 걷는다. */
        var onDisconnect: (() -> Unit)? = null

        // 아래는 주 스레드에서만 만진다(서비스 콜백 · 알림 길이 주 스레드로 넘긴 것).
        private var running = 0
        private var waiting = 0
        private var finished = 0
        /** 포그라운드 알림이 떠 있다. 내린 뒤에 다시 띄우면 지울 주인이 없는 알림이 남는다. */
        private var shown = false
        /** 알림의 시각. 다시 지을 때마다 지금으로 두면 수가 바뀔 때마다 새 알림처럼 목록 위로 올라온다. */
        private var since = 0L

        /**
         * 떠 있으면 같은 id 로 다시 띄워 글만 바꾸고, 아니면 값만 쥐었다가 다음에 뜰 때 쓴다. 모름 · 끊김은 셋 다 0 이다.
         * 낡은 수를 걷는 시한은 따로 두지 않는다. 수는 바뀔 때만 오고, 죽은 길은 [AlertStream] 이 조용함으로 알아채 끊으며 0 으로 돌린다.
         */
        fun setActivity(context: Context, running: Int, waiting: Int, finished: Int) {
            if (running == this.running && waiting == this.waiting && finished == this.finished) return
            this.running = running
            this.waiting = waiting
            this.finished = finished
            if (shown) repost(context)
        }

        private fun repost(context: Context) {
            if (!Notices.canPost(context)) return
            try {
                NotificationManagerCompat.from(context).notify(Notices.ID_KEEP_ALIVE, notification(context))
            } catch (_: SecurityException) {
                // 확인과 알림 사이에 권한이 걷혔다
            }
        }

        private fun notification(context: Context): Notification {
            val disconnect = PendingIntent.getService(
                context,
                1,
                Intent(context, KeepAliveService::class.java).setAction(ACTION_DISCONNECT),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val summary = listOfNotNull(
                if (running > 0) context.resources.getQuantityString(R.plurals.keep_alive_running, running, running) else null,
                if (waiting > 0) context.resources.getQuantityString(R.plurals.keep_alive_waiting, waiting, waiting) else null,
                if (finished > 0) context.resources.getQuantityString(R.plurals.keep_alive_finished, finished, finished) else null,
            ).joinToString(" · ").ifEmpty { null }
            val chip = StatusChip.pick(running, waiting, finished)?.let {
                val res = when (it.kind) {
                    StatusChip.Kind.WAITING -> R.string.keep_alive_chip_waiting
                    StatusChip.Kind.FINISHED -> R.string.keep_alive_chip_finished
                    StatusChip.Kind.RUNNING -> R.string.keep_alive_chip_running
                }
                context.getString(res, it.count)
            }
            return NotificationCompat.Builder(context, Notices.CHANNEL_CONNECTION)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(context.getString(R.string.keep_alive_title))
                .setContentText(summary)
                .setContentIntent(Notices.openApp(context))
                .setWhen(since)
                .setOngoing(true)
                .setSilent(true)
                .setOnlyAlertOnce(true)
                // 상태 표시줄 칩(Android 16+). 올릴 수가 없으면 승격을 걷어 아이콘만 남긴다. setColorized · 커스텀 뷰를 더하면 칩이 안 뜬다.
                .setRequestPromotedOngoing(chip != null)
                .setShortCriticalText(chip)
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

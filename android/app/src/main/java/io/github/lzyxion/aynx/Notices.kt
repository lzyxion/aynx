package io.github.lzyxion.aynx

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.atomic.AtomicInteger

/** 알림 채널 둘(`alerts` · `connection`)과 페이지 알림 · 잠김 알림. */
object Notices {
    const val CHANNEL_ALERTS = "alerts"
    const val CHANNEL_CONNECTION = "connection"
    const val ID_KEEP_ALIVE = 1
    private val nextId = AtomicInteger(100)

    fun ensureChannels(context: Context) {
        val nm = NotificationManagerCompat.from(context)
        nm.createNotificationChannel(
            NotificationChannelCompat.Builder(CHANNEL_ALERTS, NotificationManagerCompat.IMPORTANCE_DEFAULT)
                .setName(context.getString(R.string.channel_alerts))
                .build(),
        )
        nm.createNotificationChannel(
            NotificationChannelCompat.Builder(CHANNEL_CONNECTION, NotificationManagerCompat.IMPORTANCE_LOW)
                .setName(context.getString(R.string.channel_connection))
                .setShowBadge(false)
                .build(),
        )
    }

    fun state(context: Context, prefs: Prefs): Bridge.NotifyState = when {
        canPost(context) -> Bridge.NotifyState.GRANTED
        Build.VERSION.SDK_INT >= 33 && !prefs.notifyAsked -> Bridge.NotifyState.DEFAULT
        else -> Bridge.NotifyState.DENIED
    }

    fun canPost(context: Context): Boolean {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return false
        return NotificationManagerCompat.from(context).areNotificationsEnabled()
    }

    private const val EXTRA_STREAM = "io.github.lzyxion.aynx.extra.OPEN_STREAM"
    private const val EXTRA_CHAT = "io.github.lzyxion.aynx.extra.OPEN_CHAT"
    private const val EXTRA_PLANS = "io.github.lzyxion.aynx.extra.OPEN_PLANS"

    /**
     * 누르면 이미 있는 화면을 앞으로 가져온다(`singleTask`). [open] 이 있으면 페이지가 그 타일 · 작업안 화면을 연다([MainActivity] 가 건넨다).
     * [request] 는 알림마다 달라야 한다 — 같으면 `FLAG_UPDATE_CURRENT` 가 앞 알림의 대상까지 덮어쓴다.
     */
    fun openApp(context: Context, open: Bridge.Open? = null, request: Int = 0): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
            .setAction(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (open != null) {
            open.stream?.let { intent.putExtra(EXTRA_STREAM, it) }
            open.chat?.let { intent.putExtra(EXTRA_CHAT, it) }
            if (open.plans) intent.putExtra(EXTRA_PLANS, true)
        }
        return PendingIntent.getActivity(context, request, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    /** 알림을 눌러 온 intent 의 대상. 없으면 `null`. */
    fun openOf(intent: Intent?): Bridge.Open? {
        if (intent == null) return null
        return Bridge.Open.of(
            intent.getStringExtra(EXTRA_STREAM),
            intent.getStringExtra(EXTRA_CHAT),
            intent.getBooleanExtra(EXTRA_PLANS, false),
        )
    }

    fun post(context: Context, title: String, body: String, open: Bridge.Open? = null) {
        if (!canPost(context)) return
        val id = nextId.getAndIncrement()
        val n = NotificationCompat.Builder(context, CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(openApp(context, open, id))
            .setAutoCancel(true)
            .build()
        try {
            NotificationManagerCompat.from(context).notify(id, n)
        } catch (_: SecurityException) {
            // 확인과 알림 사이에 권한이 걷혔다
        }
    }
}

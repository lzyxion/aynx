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

    /** 누르면 이미 있는 화면을 앞으로 가져온다(`singleTask`). */
    fun openApp(context: Context): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
            .setAction(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    fun post(context: Context, title: String, body: String) {
        if (!canPost(context)) return
        val n = NotificationCompat.Builder(context, CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(openApp(context))
            .setAutoCancel(true)
            .build()
        try {
            NotificationManagerCompat.from(context).notify(nextId.getAndIncrement(), n)
        } catch (_: SecurityException) {
            // 확인과 알림 사이에 권한이 걷혔다
        }
    }
}

package io.github.lzyxion.aynx

import android.content.Context
import androidx.core.content.edit

class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("aynx", Context.MODE_PRIVATE)

    /** 정규화된 관문 출처(`GateAddress.normalize` 의 결과). */
    var address: String?
        get() = sp.getString(KEY_ADDRESS, null)
        set(v) = sp.edit { putString(KEY_ADDRESS, v) }

    var keepAlive: Boolean
        get() = sp.getBoolean(KEY_KEEP_ALIVE, true)
        set(v) = sp.edit { putBoolean(KEY_KEEP_ALIVE, v) }

    /** 알림 권한을 한 번이라도 물었는가(`default` 와 `denied` 를 가른다). */
    var notifyAsked: Boolean
        get() = sp.getBoolean(KEY_NOTIFY_ASKED, false)
        set(v) = sp.edit { putBoolean(KEY_NOTIFY_ASKED, v) }

    private companion object {
        const val KEY_ADDRESS = "address"
        const val KEY_KEEP_ALIVE = "keep_alive"
        const val KEY_NOTIFY_ASKED = "notify_asked"
    }
}

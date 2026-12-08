package io.github.lzyxion.aynx

import android.app.Activity
import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import androidx.core.content.edit
import java.nio.CharBuffer
import java.security.KeyStore
import java.util.Base64
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 마스터 암호를 생체 인증 전용 Keystore 키로 감싸 이 폰에 두는 곳(docs/invariants.md 전문 2 의 Android 예외 · 기본 꺼짐).
 *
 * - 파일에는 `{origin, iv, ct}` 만 둔다. 저장 때의 관문 출처가 지금 출처와 다르면 내주지 않고 지운다([Bridge.credVerdict]).
 * - 키는 호출마다 강한 생체 인증(시한 없음 · 기기 PIN 대체 없음)이고, 생체 정보가 바뀌면 Keystore 가 무효로 만든다.
 * - 암호 · 평문을 로그에 남기지 않는다. 바이트 · 글자 배열은 쓴 뒤 0 으로 채운다.
 * - 창은 한 번에 하나. 페이지가 떠나면 [cancel] 로 답 없이 걷는다.
 */
class SavedUnlock(private val context: Context) {
    private val sp = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    private class Active(val signal: CancellationSignal, var then: ((Cipher?) -> Unit)?)

    private var active: Active? = null

    fun available(): Boolean {
        val bm = context.getSystemService(BiometricManager::class.java) ?: return false
        val result = if (Build.VERSION.SDK_INT >= 30) {
            bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
        } else {
            @Suppress("DEPRECATION")
            bm.canAuthenticate()
        }
        return result == BiometricManager.BIOMETRIC_SUCCESS
    }

    /** 연결 화면의 [끄기] 줄을 보일지. 출처는 보지 않는다. */
    fun hasSaved(): Boolean = sp.getString(K_ORIGIN, null) != null

    /** [origin] 이 아닌 관문의 저장분이면 지운다(주소를 바꿨다). */
    fun keepOnly(origin: String) {
        val stored = sp.getString(K_ORIGIN, null) ?: return
        if (stored != origin) clear()
    }

    fun state(origin: String?): Bridge.CredState {
        val v = Bridge.credVerdict(available(), sp.getString(K_ORIGIN, null), complete(), origin)
        if (v.discard) clear()
        return v.state
    }

    fun clear() {
        sp.edit(commit = true) { clear() }
        try {
            keyStore().deleteEntry(ALIAS)
        } catch (_: Exception) {
        }
    }

    /** 생체 인증을 통과하면 [secret] 을 감싸 [origin] 에 묶어 둔다. [secret] 은 이 안에서 0 으로 채운다. */
    fun save(activity: Activity, origin: String, secret: CharArray, done: (Boolean) -> Unit) {
        if (active != null || !available()) {
            secret.fill('\u0000')
            return done(false)
        }
        clear()
        val cipher = try {
            Cipher.getInstance(TRANSFORM).apply { init(Cipher.ENCRYPT_MODE, newKey()) }
        } catch (_: Exception) {
            secret.fill('\u0000')
            clear()
            return done(false)
        }
        prompt(activity, cipher, R.string.bio_title_save, R.string.bio_desc_save) { c ->
            var plain: ByteArray? = null
            val ok = try {
                if (c == null) {
                    false
                } else {
                    plain = utf8(secret)
                    val ct = c.doFinal(plain)
                    val enc = Base64.getEncoder()
                    sp.edit(commit = true) {
                        putString(K_ORIGIN, origin)
                        putString(K_IV, enc.encodeToString(c.iv))
                        putString(K_CT, enc.encodeToString(ct))
                    }
                    true
                }
            } catch (_: Exception) {
                false
            } finally {
                plain?.fill(0)
                secret.fill('\u0000')
            }
            if (!ok) clear()
            done(ok)
        }
    }

    /** 생체 인증을 통과하면 [origin] 에 묶인 암호를 풀어 `done(암호, SAVED)`. 못 풀면 `done(null, 상태)`. */
    fun get(activity: Activity, origin: String, why: Bridge.CredWhy, done: (String?, Bridge.CredState) -> Unit) {
        val st = state(origin)
        if (st != Bridge.CredState.SAVED || active != null) return done(null, st)
        val dec = Base64.getDecoder()
        val (iv, ct) = try {
            dec.decode(sp.getString(K_IV, null)) to dec.decode(sp.getString(K_CT, null))
        } catch (_: Exception) {
            clear()
            return done(null, Bridge.CredState.NONE)
        }
        val cipher = try {
            val key = keyStore().getKey(ALIAS, null) as SecretKey
            Cipher.getInstance(TRANSFORM).apply { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, iv)) }
        } catch (_: KeyPermanentlyInvalidatedException) {
            clear()
            return done(null, Bridge.CredState.NONE)
        } catch (_: Exception) {
            return done(null, Bridge.CredState.SAVED)
        }
        val title = if (why == Bridge.CredWhy.UNLOCK) R.string.bio_title_unlock else R.string.bio_title_reauth
        prompt(activity, cipher, title, null) { c ->
            if (c == null) return@prompt done(null, Bridge.CredState.SAVED)
            var plain: ByteArray? = null
            try {
                plain = c.doFinal(ct)
                done(String(plain, Charsets.UTF_8), Bridge.CredState.SAVED)
            } catch (_: AEADBadTagException) {
                clear()
                done(null, Bridge.CredState.NONE)
            } catch (_: Exception) {
                done(null, Bridge.CredState.SAVED)
            } finally {
                plain?.fill(0)
            }
        }
    }

    /** 떠 있는 창을 걷는다. [silent] 면 답하지 않는다(페이지가 이미 떠났다). */
    fun cancel(silent: Boolean) {
        val a = active ?: return
        if (silent) a.then = null
        settle(a, null)
        try {
            a.signal.cancel()
        } catch (_: Exception) {
        }
    }

    private fun prompt(activity: Activity, cipher: Cipher, title: Int, description: Int?, then: (Cipher?) -> Unit) {
        val a = Active(CancellationSignal(), then)
        active = a
        val exec = activity.mainExecutor
        try {
            val b = BiometricPrompt.Builder(activity)
                .setTitle(activity.getString(title))
                .setNegativeButton(activity.getString(R.string.bio_cancel), exec) { _, _ -> settle(a, null) }
            if (description != null) b.setDescription(activity.getString(description))
            // 29 는 CryptoObject 가 곧 강한 생체 인증만이다.
            if (Build.VERSION.SDK_INT >= 30) b.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
            b.build().authenticate(
                BiometricPrompt.CryptoObject(cipher),
                a.signal,
                exec,
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) =
                        settle(a, result.cryptoObject?.cipher)

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence?) = settle(a, null)
                },
            )
        } catch (_: Exception) {
            settle(a, null)
        }
    }

    /** 창 하나의 끝은 한 번만. 늦게 온 콜백이 다음 창을 끝내지 않게 [a] 를 견준다. */
    private fun settle(a: Active, cipher: Cipher?) {
        if (active !== a) return
        active = null
        val then = a.then ?: return
        a.then = null
        then(cipher)
    }

    private fun complete(): Boolean =
        sp.getString(K_IV, null) != null && sp.getString(K_CT, null) != null &&
            try {
                keyStore().containsAlias(ALIAS)
            } catch (_: Exception) {
                false
            }

    private fun newKey(): SecretKey {
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
        // 29 는 기본값(시한 없음)이 곧 호출마다 생체 인증이다.
        if (Build.VERSION.SDK_INT >= 30) spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        gen.init(spec.build())
        return gen.generateKey()
    }

    private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    private fun utf8(chars: CharArray): ByteArray {
        val buf = Charsets.UTF_8.newEncoder().encode(CharBuffer.wrap(chars))
        val out = ByteArray(buf.remaining())
        buf.get(out)
        if (buf.hasArray()) buf.array().fill(0)
        return out
    }

    companion object {
        /** 백업 제외는 data_extraction_rules · backup_rules 의 `sharedpref` 전체 제외가 덮는다. */
        private const val FILE = "aynx_unlock"
        private const val ALIAS = "aynx_unlock_v1"
        private const val KEYSTORE = "AndroidKeyStore"
        private const val TRANSFORM = "AES/GCM/NoPadding"
        private const val TAG_BITS = 128
        private const val K_ORIGIN = "origin"
        private const val K_IV = "iv"
        private const val K_CT = "ct"
    }
}

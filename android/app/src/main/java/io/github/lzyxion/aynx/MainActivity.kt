package io.github.lzyxion.aynx

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.speech.RecognizerIntent
import android.util.TypedValue
import android.view.ContextThemeWrapper
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.isGone
import androidx.core.view.isVisible
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONException
import org.json.JSONTokener

/**
 * 관문 주소를 WebView 로 여는 화면 하나. 화면은 전부 웹이고 여기는 껍데기와 다리([Bridge])뿐이다.
 *
 * 지켜야 할 것
 * - 주 프레임은 관문 출처로만 간다. 중계 주소(주 프레임 이동 · 새 창)는 앱 안의 [RelayViewer] 로, 그 밖의 http(s) 는 기기
 *   브라우저로, 다른 스킴은 버린다. 하위 프레임은 막지 않는다(원격 창이 메인 PC 의 로컬 서버를 중계 틀로 보여 준다).
 * - 중계 화면은 본 화면이 다시 읽히거나(잠김 포함) 버려지거나 관문 주소가 바뀌면 닫는다. 그 화면에는 다리가 없다.
 * - 다리 메시지는 주 프레임 · 관문 출처에서 온 것만 받는다. `addJavascriptInterface` 는 하위 프레임에도 보이니 쓰지 않는다.
 * - 뒤로 키를 Esc 로 페이지에 보내지 않는다(터미널의 AI 턴이 멈춘다).
 * - 백그라운드 유지 중에는 WebView 를 `onPause()` · `pauseTimers()` 하지 않는다. 소켓과 JS 가 계속 돌아야 한다.
 * - 오류 화면은 다음 읽기가 오류 없이 끝날 때만 걷는다. 페이지가 스스로 다시 읽는 동안 깜빡이지 않게.
 * - `uiMode` 를 configChanges 로 받아 Activity 가 다시 만들어지지 않는다. 밤/낮이 바뀌면 덮는 화면 둘만 새 테마로 다시 붙인다
 *   ([buildOverlays]). WebView 는 다시 만들지 않는다(연결을 잃는다).
 * - 덮는 화면이 없을 때는 WebView 가 포커스를 쥐어야 한다. 프런트가 `document.hasFocus()` 로 "보고 있는 중" 을 판정한다.
 * - 다른 앱의 공유는 [ShareInbox] 가 쥐기만 하고 페이지가 끌어간다. 앱이 입력 칸에 넣거나 보내는 길은 만들지 않는다.
 * - 음성 입력은 시스템 음성 인식 화면(`RecognizerIntent`)에 맡긴다. 마이크 권한(`RECORD_AUDIO`)을 두지 않는다 · 받은 글은 답할 뿐이다.
 */
class MainActivity : ComponentActivity() {
    private lateinit var prefs: Prefs
    private lateinit var root: View
    private lateinit var webHost: ViewGroup
    private lateinit var connectView: View
    private lateinit var addressInput: EditText
    private lateinit var addressError: TextView
    private lateinit var keepAliveSwitch: Switch
    private lateinit var bioRow: View
    private lateinit var savedUnlock: SavedUnlock
    private lateinit var errorView: View
    private lateinit var errorReason: TextView
    private lateinit var downloads: Downloads

    /** 덮는 화면을 지은 테마 컨텍스트. 밤/낮이 바뀌면 새로 만든다. */
    private lateinit var ui: Context
    private var uiNight = 0

    private val edge = EdgeBackground()
    private val main = Handler(Looper.getMainLooper())

    private var webView: WebView? = null
    /** 떠 있는 중계 화면. 하나만 띄운다. */
    private var relay: RelayViewer? = null
    /** 지금 다리를 건 관문 출처. */
    private var origin: String? = null

    /** 이 페이지가 `hello` 를 보낸 열림 단계의 원격 창인가. 주 프레임이 새로 읽기 시작하면 걷힌다. */
    private var pageOpen = false
    private var loadFailed = false
    private var chromeFromPage = false
    private var pageTop: Int? = null
    private var pageBottom: Int? = null

    private var foreground = false
    private var keepAliveRunning = false
    private var webPaused = false

    private lateinit var shares: ShareInbox
    /** `hello` 를 보낸 페이지의 답 통로. 요청 없이 먼저 말하는(`share-ready`) 유일한 곳이라 쥔다 · pageReset 에서 놓는다. */
    private var pageProxy: JavaScriptReplyProxy? = null
    private var announcedSid: Long? = null
    /** 알림을 눌러 온 열 곳. 페이지가 `hello` 를 보내면 한 번 건네고 비운다. */
    private var pendingOpen: Bridge.Open? = null
    /** pageReset 마다 오른다. 늦게 끝난 공유 답이 바뀐 페이지로 가지 않게. */
    private var pageGen = 0

    private val saveProxies = HashMap<Long, JavaScriptReplyProxy>()
    private val notifyAskers = ArrayList<Pair<Long, JavaScriptReplyProxy>>()
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    private val askNotify = registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ ->
        val state = Notices.state(this, prefs)
        notifyAskers.forEach { (id, proxy) -> post(proxy, Bridge.notifyAsked(id, state)) }
        notifyAskers.clear()
    }

    private val pickFiles = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val cb = fileCallback ?: return@registerForActivityResult
        fileCallback = null
        cb.onReceiveValue(if (result.resultCode == Activity.RESULT_OK) urisOf(result.data) else null)
    }

    private class VoiceAsk(val id: Long, val proxy: JavaScriptReplyProxy, val gen: Int)

    /** 띄운 음성 인식 화면에 답할 곳. 한 번에 하나. */
    private var voiceAsk: VoiceAsk? = null

    private val listenVoice = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val ask = voiceAsk ?: return@registerForActivityResult
        voiceAsk = null
        if (ask.gen != pageGen) return@registerForActivityResult
        val heard = Bridge.heard(result.resultCode, result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS))
        post(ask.proxy, Bridge.voiceHeard(ask.id, heard))
    }

    /** 매니페스트의 `<queries>` 가 없으면 Android 11+ 에서 늘 `false` 다. */
    private fun voiceAvailable(): Boolean = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).resolveActivity(packageManager) != null

    /** 잠김 알림을 이미 띄웠다. 다음 `hello` 에서 걷힌다. */
    private var lockNoticed = false

    /**
     * 백그라운드에서 페이지가 다시 읽혔는데 이만큼 기다려도 `hello` 가 없으면 잠긴 것으로 본다(잠금 쪽에는 폴리필이 없다).
     * 알림 길이 살아 있으면 서비스는 둔다(잠겨도 알림을 받는다).
     */
    private val lockCheck = Runnable {
        if (!foreground && keepAliveRunning && !pageOpen) {
            if (AlertStream.refused) stopKeepAlive()
            if (!lockNoticed) {
                lockNoticed = true
                Notices.post(this, getString(R.string.locked_title), "")
            }
        }
    }

    private fun stopKeepAlive() {
        KeepAliveService.stop(this)
        keepAliveRunning = false
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 바 아이콘의 밝음/어두움은 applyEdges 가 칠한 색에 맞춰 다시 정한다.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
        )
        window.isNavigationBarContrastEnforced = false
        setContentView(R.layout.activity_main)
        prefs = Prefs(this)
        savedUnlock = SavedUnlock(this)
        Notices.ensureChannels(this)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        root = findViewById(R.id.root)
        webHost = findViewById(R.id.web_host)
        buildOverlays(resources.configuration)

        root.background = edge
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val i = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime(),
            )
            v.setPadding(i.left, i.top, i.right, i.bottom)
            edge.set(edge.top, edge.bottom, i.top)
            WindowInsetsCompat.CONSUMED
        }
        applyEdges()

        downloads = Downloads(contentResolver) { id, ok ->
            saveProxies.remove(id)?.let { post(it, Bridge.saved(id, ok)) }
            Toast.makeText(this, if (ok) R.string.saved_toast else R.string.save_failed_toast, Toast.LENGTH_SHORT).show()
        }
        KeepAliveService.onDisconnect = { finishAndRemoveTask() }
        // 알림 길이 거절됐는데 원격 창도 안 열려 있으면 서비스가 쥘 것이 없다
        AlertStream.onRefused = { if (!foreground && keepAliveRunning && !pageOpen) stopKeepAlive() }
        shares = ShareInbox.get(this)
        shares.onReady = { announceShare() }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = onBack()
        })

        val saved = prefs.address
        if (saved == null || intent?.action == ACTION_SETTINGS) {
            if (saved != null) origin = saved
            showConnect()
        } else {
            load(saved)
        }
        // 최근 앱에서 다시 열면 처음의 공유 intent 가 또 온다.
        val fromHistory = ((intent?.flags ?: 0) and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0
        if (savedInstanceState == null && !fromHistory) {
            shares.receive(intent)
            takeOpen(intent)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action == ACTION_SETTINGS) showConnect()
        // 공유는 쥐기만 한다. 연결 화면 · 오류 화면은 그대로 두고 페이지가 뜨면 건넨다.
        shares.receive(intent)
        takeOpen(intent)
    }

    /** 알림을 눌러 왔으면 열 곳을 쥐고, 페이지가 떠 있으면 곧바로 건넨다. */
    private fun takeOpen(intent: Intent?) {
        pendingOpen = Notices.openOf(intent) ?: return
        deliverOpen()
    }

    private fun deliverOpen() {
        val p = pageProxy ?: return
        val o = pendingOpen ?: return
        pendingOpen = null
        post(p, Bridge.open(o))
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if ((newConfig.uiMode and Configuration.UI_MODE_NIGHT_MASK) != uiNight) {
            buildOverlays(newConfig)
            relay?.retheme(ui)
            applyEdges()
        }
    }

    /**
     * 덮는 화면 둘을 [config] 의 밤/낮 테마로 (다시) 지어 web_host 위에 붙인다.
     * 다시 지을 때는 입력 중인 주소 · 스위치 · 주소 오류 · 오류 문구 · 보임 상태를 옮긴다.
     */
    private fun buildOverlays(config: Configuration) {
        val old = if (::connectView.isInitialized) {
            OverlayState(
                address = addressInput.text.toString(),
                selection = addressInput.selectionStart to addressInput.selectionEnd,
                addressFocused = addressInput.hasFocus(),
                addressErrorShown = addressError.isVisible,
                keepAlive = keepAliveSwitch.isChecked,
                connectShown = connectView.isVisible,
                errorReason = errorReason.text,
                errorShown = errorView.isVisible,
            )
        } else null
        if (old != null) {
            (root as ViewGroup).removeView(connectView)
            (root as ViewGroup).removeView(errorView)
        }

        uiNight = config.uiMode and Configuration.UI_MODE_NIGHT_MASK
        ui = ContextThemeWrapper(createConfigurationContext(config), R.style.Theme_Aynx)
        val inflater = LayoutInflater.from(ui)
        val host = root as ViewGroup
        connectView = inflater.inflate(R.layout.overlay_connect, host, false)
        errorView = inflater.inflate(R.layout.overlay_error, host, false)
        // 연결 화면이 맨 위. [주소 바꾸기]는 오류 화면을 둔 채 그 위에 연결 화면을 띄운다.
        host.addView(errorView)
        host.addView(connectView)
        addressInput = connectView.findViewById(R.id.address)
        addressError = connectView.findViewById(R.id.address_error)
        keepAliveSwitch = connectView.findViewById(R.id.keep_alive)
        bioRow = connectView.findViewById(R.id.bio_row)
        bioRow.isVisible = savedUnlock.hasSaved()
        connectView.findViewById<Button>(R.id.bio_off).setOnClickListener {
            savedUnlock.cancel(silent = false)
            savedUnlock.clear()
            bioRow.isVisible = false
        }
        errorReason = errorView.findViewById(R.id.error_reason)

        connectView.findViewById<Button>(R.id.connect_button).setOnClickListener { submitAddress() }
        addressInput.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_GO) {
                submitAddress()
                true
            } else false
        }
        errorView.findViewById<Button>(R.id.retry).setOnClickListener { retry() }
        errorView.findViewById<Button>(R.id.change_address).setOnClickListener { showConnect() }

        if (old != null) {
            addressInput.setText(old.address)
            val len = addressInput.text.length
            addressInput.setSelection(old.selection.first.coerceIn(0, len), old.selection.second.coerceIn(0, len))
            addressError.isVisible = old.addressErrorShown
            keepAliveSwitch.isChecked = old.keepAlive
            errorReason.text = old.errorReason
            connectView.isVisible = old.connectShown
            errorView.isVisible = old.errorShown
            if (old.connectShown && old.addressFocused) addressInput.requestFocus()
        }
        // 값을 옮긴 뒤에 건다. 옮기는 setChecked 가 저장을 부르지 않게.
        keepAliveSwitch.setOnCheckedChangeListener { _, checked -> prefs.keepAlive = checked }
    }

    private class OverlayState(
        val address: String,
        val selection: Pair<Int, Int>,
        val addressFocused: Boolean,
        val addressErrorShown: Boolean,
        val keepAlive: Boolean,
        val connectShown: Boolean,
        val errorReason: CharSequence,
        val errorShown: Boolean,
    )

    /** 덮는 화면이 없을 때만 WebView 에 포커스를 준다(주소 칸 입력을 뺏지 않게). */
    private fun focusWeb() {
        if (connectView.isVisible || errorView.isVisible || relay != null) return
        val wv = webView ?: return
        if (!wv.hasFocus()) wv.requestFocus()
    }

    override fun onStart() {
        super.onStart()
        foreground = true
        main.removeCallbacks(lockCheck)
        if (keepAliveRunning) stopKeepAlive()
        if (webPaused) {
            webView?.onResume()
            webPaused = false
        }
        relay?.resume()
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    override fun onStop() {
        super.onStop()
        foreground = false
        savedUnlock.cancel(silent = false)
        if (isChangingConfigurations || isFinishing) return
        relay?.pause()
        // 잠금 쪽 페이지에서 떠나도 띄운다(알림 길은 잠겨도 받는다). 오류 화면 · 페이지 없음이면 띄우지 않는다.
        if (prefs.keepAlive && webView != null && origin != null && !loadFailed && !errorView.isVisible) {
            keepAliveRunning = KeepAliveService.start(this)
        } else {
            webView?.onPause()
            webPaused = true
        }
    }

    override fun onDestroy() {
        main.removeCallbacks(lockCheck)
        if (keepAliveRunning) stopKeepAlive()
        KeepAliveService.onDisconnect = null
        AlertStream.onRefused = null
        shares.onReady = null
        savedUnlock.cancel(silent = true)
        downloads.shutdown()
        fileCallback?.onReceiveValue(null)
        fileCallback = null
        webView?.let(::discardWebView)
        webView = null
        super.onDestroy()
    }

    private fun onBack() {
        val r = relay
        when {
            connectView.isVisible && origin != null && webView != null -> hideConnect()
            r != null && !errorView.isVisible -> r.back()
            !errorView.isVisible && webView?.canGoBack() == true -> webView?.goBack()
            else -> moveTaskToBack(true)
        }
    }

    // ── 주소 ──

    private fun showConnect() {
        addressInput.setText(origin ?: prefs.address ?: "")
        addressInput.setSelection(addressInput.text.length)
        addressError.isVisible = false
        keepAliveSwitch.isChecked = prefs.keepAlive
        bioRow.isVisible = savedUnlock.hasSaved()
        connectView.isVisible = true
        applyEdges()
    }

    private fun hideConnect() {
        connectView.isVisible = false
        getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(addressInput.windowToken, 0)
        applyEdges()
        focusWeb()
    }

    private fun submitAddress() {
        val normalized = GateAddress.normalize(addressInput.text.toString(), BuildConfig.DEBUG)
        if (normalized == null) {
            addressError.isVisible = true
            return
        }
        savedUnlock.keepOnly(normalized)
        prefs.address = normalized
        prefs.keepAlive = keepAliveSwitch.isChecked
        val sameAsOpen = normalized == origin && webView != null && !errorView.isVisible
        hideConnect()
        if (!sameAsOpen) load(normalized)
    }

    private fun load(target: String) {
        if (target != origin) closeRelay()
        val wv = webView ?: createWebView().also { webView = it }
        if (target != origin || !bridgeAttached) attachBridge(wv, target)
        origin = target
        connectView.isVisible = false
        focusWeb()
        wv.loadUrl("$target/")
    }

    private fun retry() {
        val o = origin ?: return showConnect()
        errorReason.setText(R.string.retrying)
        val wv = webView ?: createWebView().also {
            webView = it
            attachBridge(it, o)
        }
        wv.loadUrl("$o/")
    }

    // ── 오류 화면 ──

    private fun showError(reason: String) {
        loadFailed = true
        errorReason.text = reason
        errorView.isVisible = true
        applyEdges()
    }

    private fun hideError() {
        if (errorView.isGone) return
        errorView.isVisible = false
        applyEdges()
        focusWeb()
    }

    // ── 가장자리 색 ──

    private fun themeBackground(): Int {
        val tv = TypedValue()
        ui.theme.resolveAttribute(android.R.attr.colorBackground, tv, true)
        return if (tv.resourceId != 0) ui.getColor(tv.resourceId) else tv.data
    }

    /** 덮는 화면 · 중계 화면이 떠 있으면 테마 바탕색, 아니면 페이지가 알린 색. */
    private fun applyEdges() {
        val overlay = connectView.isVisible || errorView.isVisible || relay != null
        val bg = themeBackground()
        val top = if (overlay) bg else pageTop ?: bg
        val bottom = if (overlay) bg else pageBottom ?: bg
        edge.set(top, bottom)
        val bars = WindowCompat.getInsetsController(window, root)
        bars.isAppearanceLightStatusBars = Bridge.isLight(top)
        bars.isAppearanceLightNavigationBars = Bridge.isLight(bottom)
    }

    private fun readBodyColor(wv: WebView) {
        wv.evaluateJavascript("getComputedStyle(document.body).backgroundColor") { json ->
            if (chromeFromPage || wv !== webView) return@evaluateJavascript
            val css = try {
                JSONTokener(json).nextValue() as? String
            } catch (_: JSONException) {
                null
            } ?: return@evaluateJavascript
            val color = Bridge.parseColor(css) ?: return@evaluateJavascript
            pageTop = color
            pageBottom = color
            applyEdges()
        }
    }

    // ── WebView ──

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): WebView {
        val wv = WebView(this)
        wv.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
            // 시스템 글꼴 배율이 터미널 칸 셈을 흔들지 않게
            textZoom = 100
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(true)
            userAgentString = "$userAgentString AynxAndroid/${BuildConfig.VERSION_NAME}"
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(wv.settings, false)
        }
        CookieManager.getInstance().setAcceptCookie(true)
        wv.webViewClient = GateClient()
        wv.webChromeClient = GateChrome()
        webHost.addView(wv)
        bridgeAttached = false
        return wv
    }

    private fun discardWebView(wv: WebView) {
        closeRelay()
        webHost.removeView(wv)
        wv.stopLoading()
        wv.destroy()
    }

    private fun pageReset() {
        closeRelay()
        pageOpen = false
        chromeFromPage = false
        savedUnlock.cancel(silent = true)
        downloads.abortAll()
        saveProxies.clear()
        notifyAskers.clear()
        // 대기 공유는 지우지 않는다(잠금 해제 뒤의 페이지가 가져간다).
        pageProxy = null
        announcedSid = null
        pageGen++
    }

    /** 앱 페이지가 떠 있고 준비된 공유를 아직 알리지 않았으면 `share-ready` 한 번. */
    private fun announceShare() {
        val sid = shares.readySid ?: return
        val p = pageProxy ?: return
        if (announcedSid == sid) return
        announcedSid = sid
        post(p, Bridge.shareReady())
    }

    private fun openExternal(url: String) {
        if (!GateAddress.isHttp(url)) return
        val intent = Intent(Intent.ACTION_VIEW, url.toUri())
            .addCategory(Intent.CATEGORY_BROWSABLE)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, R.string.no_app, Toast.LENGTH_SHORT).show()
        }
    }

    // ── 중계 화면 ──

    private fun isRelayUrl(url: String): Boolean {
        val o = origin ?: return false
        return GateAddress.isRelay(url, o, BuildConfig.DEBUG)
    }

    /** 본 화면을 떠나는 주소. 중계면 앱 안의 중계 화면, 아니면 기기 브라우저. */
    private fun openOutside(url: String) {
        if (isRelayUrl(url)) openRelay(url) else openExternal(url)
    }

    private fun openRelay(url: String) {
        if (webView == null) return
        val r = relay ?: RelayViewer(
            context = this,
            main = main,
            ui = ui,
            isRelay = ::isRelayUrl,
            isGate = { u -> origin?.let { GateAddress.sameOrigin(u, it) } == true },
            openExternal = ::openExternal,
            onClosed = {
                relay = null
                applyEdges()
                focusWeb()
            },
        ).also {
            relay = it
            // 본 화면 바로 위 · 덮는 화면(오류 · 연결) 아래
            (root as ViewGroup).addView(it.view, (root as ViewGroup).indexOfChild(webHost) + 1)
            applyEdges()
        }
        r.load(url)
    }

    private fun closeRelay() {
        relay?.close()
    }

    private inner class GateClient : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame) return false
            val url = request.url.toString()
            val o = origin
            if (o != null && GateAddress.sameOrigin(url, o)) return false
            openOutside(url)
            return true
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            if (view !== webView) return
            loadFailed = false
            pageReset()
            if (!foreground && keepAliveRunning) {
                main.removeCallbacks(lockCheck)
                main.postDelayed(lockCheck, LOCK_GRACE_MS)
            }
        }

        override fun onPageFinished(view: WebView, url: String?) {
            if (view !== webView || loadFailed) return
            hideError()
            focusWeb()
            val o = origin
            if (!chromeFromPage && url != null && o != null && GateAddress.sameOrigin(url, o)) readBodyColor(view)
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (view !== webView || !request.isForMainFrame) return
            showError(getString(R.string.error_unreachable))
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (view !== webView || !request.isForMainFrame) return
            val code = response.statusCode
            if (code < 400) return
            showError(
                when (code) {
                    502 -> getString(R.string.error_off)
                    421 -> getString(R.string.error_misdirected)
                    else -> getString(R.string.error_http, code)
                },
            )
        }

        @SuppressLint("WebViewClientOnReceivedSslError")
        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            val o = origin
            if (view === webView && o != null && GateAddress.sameOrigin(error.url, o)) {
                showError(getString(R.string.error_ssl))
            }
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (view !== webView) {
                (view.parent as? ViewGroup)?.removeView(view)
                view.destroy()
                return true
            }
            discardWebView(view)
            pageReset()
            val o = origin
            val fresh = createWebView()
            webView = fresh
            if (o != null) attachBridge(fresh, o)
            showError(getString(R.string.error_crashed))
            return true
        }
    }

    private inner class GateChrome : WebChromeClient() {
        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            if (!isUserGesture) return false
            val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
            transport.webView = PopupCatcher(this@MainActivity, main, ::openOutside).webView
            resultMsg.sendToTarget()
            return true
        }

        override fun onShowFileChooser(
            webView: WebView,
            filePathCallback: ValueCallback<Array<Uri>>,
            fileChooserParams: FileChooserParams,
        ): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = filePathCallback
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, fileChooserParams.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
            val mimes = mimeTypes(fileChooserParams.acceptTypes)
            if (mimes.isNotEmpty()) intent.putExtra(Intent.EXTRA_MIME_TYPES, mimes)
            return try {
                pickFiles.launch(intent)
                true
            } catch (_: ActivityNotFoundException) {
                fileCallback = null
                false
            }
        }

        override fun onPermissionRequest(request: PermissionRequest) = request.deny()

        override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: GeolocationPermissions.Callback) {
            callback.invoke(origin, false, false)
        }
    }

    // ── 다리 ──

    private var bridgeAttached = false

    private fun attachBridge(wv: WebView, target: String) {
        bridgeAttached = false
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        try {
            WebViewCompat.removeWebMessageListener(wv, Bridge.NAME)
        } catch (_: Exception) {
        }
        try {
            WebViewCompat.addWebMessageListener(wv, Bridge.NAME, setOf(target)) { view, message, sourceOrigin, isMainFrame, reply ->
                if (view !== webView || !isMainFrame) return@addWebMessageListener
                val scheme = sourceOrigin.scheme ?: return@addWebMessageListener
                val host = sourceOrigin.host ?: return@addWebMessageListener
                if (GateAddress.origin(scheme, host, sourceOrigin.port) != origin) return@addWebMessageListener
                Bridge.parse(message.data)?.let { onBridge(it, reply) }
            }
            bridgeAttached = true
        } catch (_: IllegalArgumentException) {
            // 허용 출처 규칙으로 받지 못하는 주소면 다리 없이 돈다
        }
    }

    // 답할 proxy 는 다리 리스너가 준 것뿐이니 WEB_MESSAGE_LISTENER 는 이미 있다.
    @SuppressLint("RequiresFeature")
    private fun post(proxy: JavaScriptReplyProxy, json: String) {
        try {
            proxy.postMessage(json)
        } catch (_: Exception) {
            // 프레임이 이미 사라졌다
        }
    }

    private fun onBridge(msg: Bridge.In, reply: JavaScriptReplyProxy) {
        when (msg) {
            Bridge.In.Hello -> {
                pageOpen = true
                lockNoticed = false
                main.removeCallbacks(lockCheck)
                post(
                    reply,
                    Bridge.state(
                        Notices.state(this, prefs),
                        prefs.keepAlive,
                        Bridge.AppInfo(BuildConfig.VERSION_NAME, !BuildConfig.DEBUG),
                        voiceAvailable(),
                    ),
                )
                pageProxy = reply
                announceShare()
                deliverOpen()
            }
            is Bridge.In.NotifyAsk -> {
                if (Build.VERSION.SDK_INT >= 33 && foreground &&
                    ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                ) {
                    notifyAskers += msg.id to reply
                    if (notifyAskers.size == 1) {
                        prefs.notifyAsked = true
                        askNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
                    }
                } else {
                    post(reply, Bridge.notifyAsked(msg.id, Notices.state(this, prefs)))
                }
            }
            is Bridge.In.Notify -> Notices.post(this, msg.title, msg.body)
            is Bridge.In.SaveBegin -> {
                if (!saveProxies.containsKey(msg.id)) saveProxies[msg.id] = reply
                downloads.begin(msg)
            }
            is Bridge.In.SaveChunk -> downloads.chunk(msg)
            is Bridge.In.SaveEnd -> downloads.end(msg.id)
            is Bridge.In.SaveAbort -> {
                downloads.abort(msg.id)
                saveProxies.remove(msg.id)
            }
            is Bridge.In.ClipRead -> {
                val clip = getSystemService(ClipboardManager::class.java)?.primaryClip
                val text = if (clip != null && clip.itemCount > 0) clip.getItemAt(0).coerceToText(this)?.toString() else null
                post(reply, Bridge.clip(msg.id, text?.take(Bridge.MAX_CLIP)))
            }
            is Bridge.In.ClipWrite ->
                getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Aynx", msg.text))
            is Bridge.In.Chrome -> {
                chromeFromPage = true
                pageTop = msg.top
                pageBottom = msg.bottom
                applyEdges()
            }
            is Bridge.In.CredState -> post(reply, Bridge.cred(msg.id, savedUnlock.state(origin)))
            is Bridge.In.CredSave -> {
                val o = origin
                if (o == null || !foreground) {
                    msg.secret.fill('\u0000')
                    post(reply, Bridge.credSaved(msg.id, false))
                } else {
                    savedUnlock.save(this, o, msg.secret) { ok -> post(reply, Bridge.credSaved(msg.id, ok)) }
                }
            }
            is Bridge.In.CredGet -> {
                val o = origin
                if (o == null || !foreground) {
                    post(reply, Bridge.credMissed(msg.id, savedUnlock.state(o)))
                } else {
                    savedUnlock.get(this, o, msg.why) { secret, state ->
                        post(reply, if (secret != null) Bridge.credGot(msg.id, secret) else Bridge.credMissed(msg.id, state))
                    }
                }
            }
            Bridge.In.CredClear -> savedUnlock.clear()
            is Bridge.In.SharePeek -> {
                val gen = pageGen
                shares.peek { head -> if (gen == pageGen) post(reply, Bridge.share(msg.id, head)) }
            }
            is Bridge.In.ShareRead -> {
                val gen = pageGen
                shares.read(msg.sid, msg.file, msg.at) { data -> if (gen == pageGen) post(reply, Bridge.shareChunk(msg.id, data)) }
            }
            is Bridge.In.ShareDone -> shares.done(msg.sid)
            is Bridge.In.VoiceListen -> {
                // 사람이 누른 자리에서만 온다. 이미 떠 있으면 새것은 말없이 접는다.
                if (!foreground || voiceAsk != null) {
                    post(reply, Bridge.voiceHeard(msg.id, Bridge.Heard.Cancel))
                    return
                }
                voiceAsk = VoiceAsk(msg.id, reply, pageGen)
                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, msg.lang)
                    .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
                try {
                    listenVoice.launch(intent)
                } catch (_: ActivityNotFoundException) {
                    voiceAsk = null
                    post(reply, Bridge.voiceHeard(msg.id, Bridge.Heard.Fail))
                }
            }
        }
    }

    // ── 파일 고르기 ──

    private fun mimeTypes(accept: Array<String>?): Array<String> {
        val map = MimeTypeMap.getSingleton()
        return accept.orEmpty()
            .flatMap { it.split(',') }
            .map { it.trim().lowercase() }
            .filter { it.isNotEmpty() }
            .mapNotNull { if (it.startsWith('.')) map.getMimeTypeFromExtension(it.substring(1)) else it.takeIf { m -> '/' in m } }
            .distinct()
            .toTypedArray()
    }

    private fun urisOf(data: Intent?): Array<Uri>? {
        if (data == null) return null
        val clip = data.clipData
        if (clip != null && clip.itemCount > 0) return Array(clip.itemCount) { clip.getItemAt(it).uri }
        return data.data?.let { arrayOf(it) }
    }

    private companion object {
        const val ACTION_SETTINGS = "io.github.lzyxion.aynx.action.SETTINGS"
        const val LOCK_GRACE_MS = 10_000L
    }
}

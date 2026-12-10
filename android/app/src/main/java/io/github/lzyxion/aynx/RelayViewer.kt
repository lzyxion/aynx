package io.github.lzyxion.aynx

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.net.http.SslError
import android.os.Handler
import android.os.Message
import android.util.TypedValue
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.TextView
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature

/**
 * "로컬 서버 보기" 중계 페이지를 앱 안에서 여는 따로 화면(위 줄 + WebView). 기기 브라우저에는 앱의 페어링 쿠키가 없어 중계가
 * 처음 보는 기기로 보므로, 앱의 쿠키(`CookieManager` 는 앱 하나에 하나)를 그대로 쓰는 이 화면에서 연다.
 *
 * 지켜야 할 것
 * - 앱으로 가는 다리를 붙이지 않는다(`addJavascriptInterface` · WebMessage 리스너 없음). 중계된 페이지는 메인 PC 의 아무 로컬 서버다.
 * - 주 프레임은 중계 출처만 띄운다. 관문 출처로 가면 닫고(닫으면 곧 원격 창이다), 그 밖의 http(s) 는 기기 브라우저로, 다른 스킴은 버린다.
 * - 파일 고르기 · 내려받기는 받지 않는다(콜백을 두지 않아 조용히 거절된다).
 */
class RelayViewer(
    private val context: Context,
    private val main: Handler,
    ui: Context,
    private val isRelay: (String) -> Boolean,
    private val isGate: (String) -> Boolean,
    private val openExternal: (String) -> Unit,
    private val onClosed: () -> Unit,
) {
    val view = LinearLayout(context)
    private val web = WebView(context)
    private lateinit var bar: View
    private lateinit var title: TextView
    private var pageTitle: String? = null
    private var closed = false

    init {
        view.orientation = LinearLayout.VERTICAL
        view.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        setUpWebView()
        web.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        view.addView(web)
        retheme(ui)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setUpWebView() {
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
            builtInZoomControls = true
            displayZoomControls = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(true)
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(web.settings, false)
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                return !route(request.url.toString())
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                pageTitle = null
                showTitle()
            }

            @SuppressLint("WebViewClientOnReceivedSslError")
            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                handler.cancel()
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                close()
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onReceivedTitle(view: WebView, title: String?) {
                // 제목이 없는 페이지는 주소를 제목으로 알린다
                pageTitle = title?.takeUnless { it.isBlank() || view.url?.contains(it) == true }
                showTitle()
            }

            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                if (!isUserGesture || closed) return false
                val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
                transport.webView = PopupCatcher(context, main) { url -> if (route(url)) load(url) }.webView
                resultMsg.sendToTarget()
                return true
            }

            override fun onPermissionRequest(request: PermissionRequest) = request.deny()

            override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: GeolocationPermissions.Callback) {
                callback.invoke(origin, false, false)
            }
        }
    }

    /** 중계 주소면 `true`(이 화면에서 연다). 아니면 관문은 닫기 · 그 밖의 http(s) 는 기기 브라우저 · 나머지는 버린다. */
    private fun route(url: String): Boolean {
        when {
            isRelay(url) -> return true
            // WebView 콜백 안에서 그 WebView 를 없애지 않게 한 박자 미룬다.
            isGate(url) -> main.post { close() }
            GateAddress.isHttp(url) -> openExternal(url)
        }
        return false
    }

    private fun showTitle() {
        if (closed) return
        title.text = pageTitle ?: context.getString(R.string.relay_title)
    }

    /** 위 줄을 [ui] 의 테마로 (다시) 짓는다. WebView 는 그대로 둔다. */
    fun retheme(ui: Context) {
        if (::bar.isInitialized) view.removeView(bar)
        bar = LayoutInflater.from(ui).inflate(R.layout.relay_bar, view, false)
        title = bar.findViewById(R.id.relay_title)
        bar.findViewById<View>(R.id.relay_close).setOnClickListener { close() }
        bar.findViewById<View>(R.id.relay_reload).setOnClickListener { if (!closed) web.reload() }
        view.addView(bar, 0)
        val tv = TypedValue()
        ui.theme.resolveAttribute(android.R.attr.colorBackground, tv, true)
        view.setBackgroundColor(if (tv.resourceId != 0) ui.getColor(tv.resourceId) else tv.data)
        showTitle()
    }

    /** 부르는 쪽이 [isRelay] 로 가른 주소만. */
    fun load(url: String) {
        if (closed) return
        web.loadUrl(url)
        web.requestFocus()
    }

    /** 화면 안 기록이 있으면 뒤로, 없으면 닫는다. */
    fun back() {
        if (closed) return
        if (web.canGoBack()) web.goBack() else close()
    }

    fun pause() {
        if (!closed) web.onPause()
    }

    fun resume() {
        if (!closed) web.onResume()
    }

    fun close() {
        if (closed) return
        closed = true
        (view.parent as? ViewGroup)?.removeView(view)
        web.stopLoading()
        web.destroy()
        onClosed()
    }
}

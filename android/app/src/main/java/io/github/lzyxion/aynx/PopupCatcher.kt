package io.github.lzyxion.aynx

import android.content.Context
import android.graphics.Bitmap
import android.os.Handler
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * `window.open` 의 새 창을 받아 첫 http(s) 주소를 [onUrl] 에 넘기고 없어지는 임시 WebView. 그 주소를 어디서 열지는 부른 쪽이 정한다
 * (기기 브라우저 · 중계 화면). `window.open("about:blank")` 뒤 `location.replace(url)` 하는 길(중계 탭)도 여기로 온다.
 * 붙이지 않은 채로 두고, 주소가 오지 않거나 페이지가 닫으면 지운다. 다리도 설정도 없는 채로 둔다.
 */
class PopupCatcher(context: Context, private val main: Handler, private val onUrl: (String) -> Unit) {
    val webView = WebView(context)
    private var done = false
    private var destroyed = false
    private val timeout = Runnable { finish() }

    init {
        webView.settings.allowFileAccess = false
        webView.settings.allowContentAccess = false
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                take(request.url.toString())
                return true
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                if (url != null && GateAddress.isHttp(url)) {
                    view.stopLoading()
                    take(url)
                }
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                finish()
                return true
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onCloseWindow(window: WebView) {
                main.post { finish() }
            }
        }
        main.postDelayed(timeout, TIMEOUT_MS)
    }

    /** WebView 콜백 안에서 그 WebView 를 없애지 않게 한 박자 미룬다. */
    private fun take(url: String) {
        if (done) return
        done = true
        if (GateAddress.isHttp(url)) onUrl(url)
        main.post { finish() }
    }

    fun finish() {
        done = true
        main.removeCallbacks(timeout)
        if (destroyed) return
        destroyed = true
        webView.stopLoading()
        webView.destroy()
    }

    private companion object {
        const val TIMEOUT_MS = 60_000L
    }
}

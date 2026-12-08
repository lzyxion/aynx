package io.github.lzyxion.aynx

import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable

/** 루트의 인셋 패딩 자리를 칠한다. 위 인셋 띠는 [top], 나머지(아래 · 양옆)는 [bottom]. */
class EdgeBackground : Drawable() {
    private val paint = Paint()
    var top = 0
    var bottom = 0
    var topInset = 0

    fun set(top: Int, bottom: Int, topInset: Int = this.topInset) {
        if (top == this.top && bottom == this.bottom && topInset == this.topInset) return
        this.top = top
        this.bottom = bottom
        this.topInset = topInset
        invalidateSelf()
    }

    override fun draw(canvas: Canvas) {
        val b = bounds
        paint.color = bottom
        canvas.drawRect(b, paint)
        if (topInset > 0) {
            paint.color = top
            canvas.drawRect(b.left.toFloat(), b.top.toFloat(), b.right.toFloat(), (b.top + topInset).toFloat(), paint)
        }
    }

    override fun setAlpha(alpha: Int) = Unit
    override fun setColorFilter(colorFilter: ColorFilter?) = Unit

    @Deprecated("Deprecated in Java")
    override fun getOpacity(): Int = PixelFormat.OPAQUE
}

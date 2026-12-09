package io.github.lzyxion.aynx

/** 상시 알림이 상태 표시줄 칩(Android 16 라이브 업데이트)에 올릴 수 하나. 권한 대기 > 완료 > 실행 중 차례로 가장 급한 것만 고른다. */
object StatusChip {
    enum class Kind { WAITING, FINISHED, RUNNING }

    data class Pick(val kind: Kind, val count: Int)

    /** 셋 다 0(모름 · 끊김 포함)이면 `null`. 그때는 승격을 요청하지 않아 아이콘만 남는다. */
    fun pick(running: Int, waiting: Int, finished: Int): Pick? = when {
        waiting > 0 -> Pick(Kind.WAITING, waiting)
        finished > 0 -> Pick(Kind.FINISHED, finished)
        running > 0 -> Pick(Kind.RUNNING, running)
        else -> null
    }
}

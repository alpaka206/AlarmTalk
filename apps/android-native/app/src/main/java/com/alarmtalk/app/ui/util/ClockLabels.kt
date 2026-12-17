package com.alarmtalk.app

import androidx.annotation.StringRes

/** 24시간제 시(0~23)를 12시간제 시(1~12)로. 휠이 넘겨주는 범위 밖 값도 받는다(floor 나머지). */
internal fun hour12(hour: Int): Int = when (val value = hour.mod(12)) {
    0 -> 12
    else -> value
}

/** "6:30" — 12시간제·분 0패딩. 오전/오후는 [amPmRes] 로 따로 그린다(알람 목록·울림 화면). */
internal fun clockLabel12(hour: Int, minute: Int): String = "${hour12(hour)}:${"%02d".format(minute)}"

/** 그 시각의 오전/오후 글자 리소스. */
@StringRes
internal fun amPmRes(hour: Int): Int = if (hour < 12) R.string.rd2_am else R.string.rd2_pm

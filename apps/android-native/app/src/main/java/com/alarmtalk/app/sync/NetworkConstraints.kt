package com.alarmtalk.app.sync

import androidx.work.Constraints
import androidx.work.NetworkType

/** 동기화 작업이 공통으로 거는 조건 — 네트워크가 붙어 있을 때만 돈다. */
internal val networkConstraints: Constraints = Constraints.Builder()
    .setRequiredNetworkType(NetworkType.CONNECTED)
    .build()

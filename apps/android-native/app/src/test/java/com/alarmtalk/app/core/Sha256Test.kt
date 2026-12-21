package com.alarmtalk.app.core

import org.junit.Assert.assertEquals
import org.junit.Test

/** 캐시 키·결제 계정 바인딩이 같은 hex 를 낸다 — 형식이 바뀌면 저장된 캐시 키와 서버 계약이 어긋난다. */
class Sha256Test {
    @Test
    fun `표준 벡터와 같은 소문자 hex 를 낸다`() {
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", sha256Hex("abc"))
        assertEquals(sha256Hex("abc"), sha256Hex("abc".toByteArray(Charsets.UTF_8)))
        assertEquals("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", sha256Hex(ByteArray(0)))
    }
}

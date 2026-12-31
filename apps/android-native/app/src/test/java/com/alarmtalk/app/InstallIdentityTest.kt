package com.alarmtalk.app

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.alarmtalk.app.network.AuthSessionStore
import com.alarmtalk.app.network.AuthTokenResponse
import com.alarmtalk.app.network.AuthUser
import com.alarmtalk.app.network.GooglePlayConfirmRequest
import com.alarmtalk.app.network.GooglePlayConfirmResponse
import com.alarmtalk.app.network.InstallRequest
import com.google.gson.Gson
import java.io.File
import java.util.UUID
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * **로그인 없음 — 설치 식별자**(`docs/spec/session-and-auth.md` 「로그인 없음 — 설치 식별자로 계정을 만든다」).
 *
 *  1. 식별자는 **한 번** 만들고(무작위 UUID v4) 세션을 비워도(401·데이터 삭제) 남는다 — 같은 식별자로 같은 계정에 돌아오거나,
 *     서버가 설치 행을 뗐으면 새 계정을 받는다.
 *  2. 설치 세션은 '이 설치에 붙었다' 는 표시를 남기고 이메일을 적지 않는다. 옛 로그인 세션은 붙지 않은 것으로 읽혀 앱 시작이
 *     `POST /auth/install/adopt` 를 부른다.
 *  3. 결제 확정의 `allow_account_move` 는 **사용자가 누른 복원만** 싣는다.
 *
 * 저장소는 평문 prefs 로 세운다(`EntryRefreshKeepsTokenTest` 와 같은 방식 — 암호화 저장소는 Robolectric 에서 서지 않는다).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class InstallIdentityTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val prefsName = "install-identity-test"

    @After
    fun deleteTestPrefs() {
        context.getSharedPreferences(prefsName, Context.MODE_PRIVATE).edit().clear().commit()
        File(context.filesDir.parentFile, "shared_prefs/$prefsName.xml").delete()
    }

    private fun store() = AuthSessionStore(context.getSharedPreferences(prefsName, Context.MODE_PRIVATE))

    @Test
    fun `식별자는 한 번 만들고 세션을 비워도 남는다`() {
        val store = store()
        assertNull(store.installId())
        val first = store.installIdOrCreate()
        assertEquals("UUID v4 가 아니다: $first", 4, UUID.fromString(first).version())
        assertEquals(first, store.installIdOrCreate())
        store.saveInstallSession("t1", AuthUser(id = "u1", email = "", plan = "free"))
        store.clear()
        assertNull(store.read())
        assertEquals("세션 비우기가 설치 식별자까지 지웠다", first, store.installId())
        // 같은 파일을 새로 연 저장소도 같은 값을 읽는다(디스크에 적혔다).
        assertEquals(first, store().installId())
    }

    @Test
    fun `설치 세션은 붙은 표시를 남기고 이메일을 적지 않는다`() {
        val store = store()
        store.saveInstallSession("t1", AuthUser(id = "u1", email = "old@example.test", plan = "free"))
        assertTrue(store.isInstallLinked())
        assertEquals("", store.read()?.user?.email)
        assertEquals(AuthSessionStore.PROVIDER_INSTALL, store.read()?.provider)
        // 세션을 비우면 붙은 표시도 함께 내려간다 — 다음 세션은 다시 받는다.
        store.clear()
        assertFalse(store.isInstallLinked())
    }

    @Test
    fun `옛 로그인 세션은 붙지 않은 것으로 읽힌다`() {
        val store = store()
        store.saveAppSession(AuthTokenResponse(token = "t-old", user = AuthUser(id = "u1", email = "a@example.test", plan = "free")))
        assertNotNull(store.read())
        assertFalse("옛 로그인 세션을 이미 바꾼 것으로 읽는다 — adopt 를 부르지 않는다", store.isInstallLinked())
    }

    @Test
    fun `이메일 칸이 빈 문자열이거나 null 이어도 읽힌다`() {
        val gson = Gson()
        val empty = gson.fromJson("""{"id":"u1","email":"","plan":"free"}""", AuthUser::class.java)
        assertEquals("", empty.email)
        val missing = gson.fromJson("""{"id":"u1","email":null,"plan":"free"}""", AuthUser::class.java)
        val saved = store().saveInstallSession("t1", missing)
        assertEquals("", saved.user.email)
    }

    @Test
    fun `설치 요청은 install_id 와 platform 을 싣는다`() {
        val json = Gson().toJson(InstallRequest(installId = "00000000-0000-4000-8000-000000000000"))
        assertEquals("""{"install_id":"00000000-0000-4000-8000-000000000000","platform":"android"}""", json)
    }

    @Test
    fun `계정 옮기기 허락은 사용자가 누른 복원만 싣는다`() {
        assertTrue(purchaseConfirmAllowsAccountMove(PurchaseConfirmOrigin.UserRestore))
        assertFalse(purchaseConfirmAllowsAccountMove(PurchaseConfirmOrigin.UserPurchase))
        assertFalse(purchaseConfirmAllowsAccountMove(PurchaseConfirmOrigin.AutoReconcile))
        val gson = Gson()
        val auto = gson.toJson(GooglePlayConfirmRequest(purchaseToken = "p", productId = "x", packageName = "a"))
        assertFalse("자동 대조가 allow_account_move 를 싣는다: $auto", auto.contains("allow_account_move"))
        val restore = gson.toJson(
            GooglePlayConfirmRequest(purchaseToken = "p", productId = "x", packageName = "a", allowAccountMove = true),
        )
        assertTrue(restore.contains(""""allow_account_move":true"""))
        val moved = gson.fromJson(
            """{"success":true,"account_moved":true,"token":"t2","user":{"id":"u2","email":"","plan":"plus"}}""",
            GooglePlayConfirmResponse::class.java,
        )
        assertTrue(moved.accountMoved)
        assertEquals("u2", moved.user?.id)
    }
}

package com.alarmtalk.app

import com.alarmtalk.app.billing.productIds
import com.alarmtalk.app.billing.renewsAutomatically
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.Purchase
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Play 구매에서 읽는 두 값(상품 ID·자동 갱신)이 billing 판을 올려도 그대로인지 본다(2026-12-31 billing 8.3 → 9.2.1).
 *
 * 구매 JSON 은 Play 가 주는 모양 그대로 만든다 — 옛 모양(`productIds`·`autoRenewing`)과, 9.2 가 먼저 읽는 새 `products`
 * 배열이 함께 실린 모양. 실결제는 이 테스트로 대신할 수 없다(`docs/spec/billing-lifecycle.md` 의 실기기 확인).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PlayPurchaseFieldsTest {

    private fun purchase(json: String) = Purchase(json, "signature")

    @Test
    fun `옛 모양 구매는 8_x 와 같은 칸을 읽는다`() {
        val renewing = purchase(
            """{"orderId":"GPA.1","packageName":"com.alarmtalk.app","productIds":["personal_monthly"],""" +
                """"purchaseTime":1,"purchaseState":0,"purchaseToken":"t1","quantity":1,"autoRenewing":true,"acknowledged":true}""",
        )
        assertEquals(listOf("personal_monthly"), renewing.productIds)
        assertTrue(renewing.renewsAutomatically)

        val cancelled = purchase(
            """{"orderId":"GPA.2","productIds":["personal_monthly"],"purchaseState":0,"purchaseToken":"t2","autoRenewing":false}""",
        )
        assertFalse(cancelled.renewsAutomatically)
    }

    @Test
    fun `새 products 배열이 함께 와도 상품 ID 는 옛 칸, 자동 갱신은 상품 칸이 이긴다`() {
        // 9.2 의 `isAutoRenewing` 은 첫 상품의 값을 먼저 본다 — 두 칸이 어긋나는 일은 Play 쪽 결함이지만, 어느 쪽을 읽는지는 고정해 둔다.
        val p = purchase(
            """{"orderId":"GPA.3","productIds":["personal_monthly"],"purchaseState":0,"purchaseToken":"t3","autoRenewing":true,""" +
                """"products":[{"productId":"personal_monthly","quantity":1,"autoRenewing":false}]}""",
        )
        assertEquals(listOf("personal_monthly"), p.productIds)
        assertFalse(p.renewsAutomatically)
    }

    @Test
    fun `1회성 상품 보류를 켜지 않으면 결제 클라이언트를 만들 수 없다`() {
        // PlayBillingManager 가 `enableOneTimeProducts()` 를 지우지 말라고 적은 이유 — 9.2.1 에서도 그대로인지 본다.
        assertThrows(IllegalArgumentException::class.java) {
            PendingPurchasesParams.newBuilder().build()
        }
        PendingPurchasesParams.newBuilder().enableOneTimeProducts().build()
        // 상품 종류 상수도 그대로다(서버·화면이 SUBS 하나만 다룬다).
        assertEquals("subs", BillingClient.ProductType.SUBS)
    }
}

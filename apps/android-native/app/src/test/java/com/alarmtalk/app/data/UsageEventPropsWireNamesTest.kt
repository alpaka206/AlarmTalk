package com.alarmtalk.app.data

import com.google.gson.annotations.SerializedName
import java.io.File
import java.lang.reflect.Modifier
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 사용 기록 칸([UsageEventProps])의 **전송 이름**은 필드 이름이 아니라 `@SerializedName` 이 정한다.
 *
 * ⚠ 릴리스 빌드의 R8 이 이름표 없는 필드를 `a`·`b` 로 줄인다 — 유닛 테스트·디버그 빌드는 이름을 줄이지 않아 Gson 출력만
 *   봐서는 이 버그가 보이지 않는다. 1.3.0(38)이 그렇게 나가 서버 `.strict()` 가 배치째 400 을 냈다(Sentry ALARMTALK-ANDROID-1X).
 *   그래서 출력이 아니라 **이름표가 달렸는지**를 본다.
 */
class UsageEventPropsWireNamesTest {
    private val wireFields = UsageEventProps::class.java.declaredFields
        .filterNot { Modifier.isStatic(it.modifiers) || it.isSynthetic }

    @Test
    fun `모든 칸에 이름표가 있다 — R8 이 이름을 줄여도 서버 칸 이름으로 나간다`() {
        val missing = wireFields.filter { it.getAnnotation(SerializedName::class.java) == null }.map { it.name }
        assertTrue("@SerializedName 이 없는 칸: $missing", missing.isEmpty())
    }

    @Test
    fun `이름표 목록이 서버 스키마의 칸 목록과 같다`() {
        val appNames = wireFields.mapNotNull { it.getAnnotation(SerializedName::class.java)?.value }.toSortedSet()
        assertEquals(serverPropNames(), appNames)
    }

    /** `packages/shared/src/schemas/usage-event.ts` 의 `UsageEventPropsSchema` 안 `z.object({ … }).strict()` 의 칸 이름. */
    private fun serverPropNames(): Set<String> {
        val source = File("../../../packages/shared/src/schemas/usage-event.ts").readText()
        val start = source.indexOf("export const UsageEventPropsSchema")
        val body = source.substring(source.indexOf("z.object({", start), source.indexOf("}).strict()", start))
        return Regex("""^\s{4}([a-z_]+):""", RegexOption.MULTILINE).findAll(body).map { it.groupValues[1] }.toSortedSet()
    }
}

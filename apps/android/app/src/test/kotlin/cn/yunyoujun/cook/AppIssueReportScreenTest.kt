package cn.yunyoujun.cook

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import cn.yunyoujun.cook.data.local.AndroidDiagnosticsBuffer
import cn.yunyoujun.cook.data.remote.SupportHttpResponse
import cn.yunyoujun.cook.data.remote.SupportHttpTransport
import cn.yunyoujun.cook.data.remote.SupportIssueClient
import cn.yunyoujun.cook.ui.screens.AppIssueReportScreen
import cn.yunyoujun.cook.ui.screens.diagnosticSummary
import cn.yunyoujun.cook.ui.theme.CookTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class AppIssueReportScreenTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun keepsDraftAndReusesIdempotencyKeyAcrossRetry() {
        val keys = mutableListOf<String>()
        var attempts = 0
        val client = SupportIssueClient(
            version = "2.0.1",
            enabled = true,
            transport = SupportHttpTransport { url, headers, _ ->
                when {
                    url.endsWith("/api/v1/feedback/guest") -> SupportHttpResponse(
                        200,
                        mapOf("Set-Cookie" to listOf("__Host-ylf-support-guest=g1; Path=/; Secure; HttpOnly")),
                        """{"kind":"guest","csrfToken":"c1"}""",
                    )
                    url.endsWith("/api/v1/private-feedback") -> {
                        attempts += 1
                        headers["idempotency-key"]?.let(keys::add)
                        if (attempts == 1) {
                            SupportHttpResponse(503, emptyMap(), """{"error":"down"}""")
                        } else {
                            SupportHttpResponse(
                                201,
                                emptyMap(),
                                """{"receipt":{"id":"fb-9","productId":"cook","ticketId":"tk9","ticketUrl":"https://support.yunle.fun/tickets/tk9#access=xyz"}}""",
                            )
                        }
                    }
                    else -> error("Unexpected URL: $url")
                }
            },
        )
        val buffer = AndroidDiagnosticsBuffer(crashMarkerFile = null)
        compose.setContent {
            CookTheme {
                AppIssueReportScreen(
                    client = client,
                    diagnosticsBuffer = buffer,
                    onOpenPrivacy = {},
                    onBack = {},
                )
            }
        }

        val submit = compose.onNodeWithTag("issue.submit")
        val description = compose.onNodeWithTag("issue.description")
        submit.assertIsNotEnabled()
        description.performTextReplacement("短")
        submit.assertIsNotEnabled()

        description.performTextReplacement("启动后进入冰箱页面偶尔卡顿")
        submit.performScrollTo().assertIsEnabled().performClick()
        compose.onNodeWithText("暂时无法连接支持中心。内容已保留，可以重试。").assertIsDisplayed()
        description.assertTextContains("启动后进入冰箱页面偶尔卡顿")

        submit.performScrollTo().assertIsEnabled().performClick()
        compose.onNodeWithText("故障已收到").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("反馈编号：fb-9").assertIsDisplayed()
        compose.onNodeWithText("请勿公开分享", substring = true).performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("查看私密工单与回复").performScrollTo().assertIsDisplayed()
        assertEquals(2, keys.size)
        assertEquals(keys[0], keys[1])
    }

    @Test
    fun requiresDiagnosticsPreviewBeforeOptInAndRetriesAttachmentSeparately() {
        var diagAttempts = 0
        var ticketPosts = 0
        val client = SupportIssueClient(
            version = "2.0.1",
            enabled = true,
            transport = SupportHttpTransport { url, _, _ ->
                when {
                    url.endsWith("/api/v1/feedback/guest") -> SupportHttpResponse(
                        200,
                        mapOf("Set-Cookie" to listOf("__Host-ylf-support-guest=g2; Path=/; Secure; HttpOnly")),
                        """{"kind":"guest","csrfToken":"c2"}""",
                    )
                    url.endsWith("/api/v1/private-feedback") -> {
                        ticketPosts += 1
                        SupportHttpResponse(
                            201,
                            emptyMap(),
                            """{"receipt":{"id":"fb-10","productId":"cook","ticketId":"tk10","ticketUrl":"https://support.yunle.fun/tickets/tk10#access=xyz"}}""",
                        )
                    }
                    url.endsWith("/api/v1/tickets/tk10/diagnostics") -> {
                        diagAttempts += 1
                        if (diagAttempts == 1) SupportHttpResponse(503, emptyMap(), """{"ok":false}""")
                        else SupportHttpResponse(200, emptyMap(), """{"ok":true}""")
                    }
                    else -> error("Unexpected URL: $url")
                }
            },
        )
        val buffer = AndroidDiagnosticsBuffer(crashMarkerFile = null)
        buffer.recordEvent(AndroidDiagnosticsBuffer.EVENT_SYNC_FAILED)
        compose.setContent {
            CookTheme {
                AppIssueReportScreen(
                    client = client,
                    diagnosticsBuffer = buffer,
                    onOpenPrivacy = {},
                    onBack = {},
                )
            }
        }

        val toggle = compose.onNode(androidx.compose.ui.test.isToggleable())
        compose.onNodeWithTag("issue.description").performTextReplacement("同步失败后想附带诊断信息")
        toggle.assertIsNotEnabled()
        compose.onNodeWithText("预览将发送的摘要").performScrollTo().performClick()
        toggle.assertIsEnabled().performClick()

        compose.onNodeWithTag("issue.submit").performScrollTo().performClick()
        compose.onNodeWithText("故障已提交，但诊断摘要暂未附带成功，可点击下方重试。").performScrollTo().assertIsDisplayed()
        assertEquals(1, ticketPosts)
        assertEquals(1, diagAttempts)

        compose.onNodeWithText("重试附带诊断摘要").performScrollTo().performClick()
        compose.onNodeWithText("已随工单附带脱敏诊断摘要。").performScrollTo().assertIsDisplayed()
        assertEquals(1, ticketPosts)
        assertEquals(2, diagAttempts)
    }

    @Test
    fun blocksSubmittingStaleDiagnosticsSnapshotAfterRetentionWindow() {
        var nowMs = 1_000_000L
        var ticketPosts = 0
        val client = SupportIssueClient(
            version = "2.0.1",
            enabled = true,
            transport = SupportHttpTransport { url, _, _ ->
                ticketPosts += 1
                error("Unexpected request: $url")
            },
        )
        val buffer = AndroidDiagnosticsBuffer(crashMarkerFile = null) { nowMs }
        buffer.recordEvent(AndroidDiagnosticsBuffer.EVENT_SYNC_FAILED, timeMs = nowMs)
        compose.setContent {
            CookTheme {
                AppIssueReportScreen(
                    client = client,
                    diagnosticsBuffer = buffer,
                    onOpenPrivacy = {},
                    onBack = {},
                )
            }
        }

        compose.onNodeWithTag("issue.description").performTextReplacement("诊断过期后应该取消附带并提示用户")
        compose.onNodeWithText("预览将发送的摘要").performScrollTo().performClick()
        compose.onNode(androidx.compose.ui.test.isToggleable()).assertIsEnabled().performClick()

        nowMs += 16 * 60 * 1000L
        compose.onNodeWithTag("issue.submit").performScrollTo().performClick()

        compose.onNodeWithText("诊断摘要已超过 15 分钟有效期，已取消附带勾选。请刷新预览后再提交，或直接提交故障。")
            .performScrollTo()
            .assertIsDisplayed()
        assertEquals(0, ticketPosts)

        buffer.recordEvent(AndroidDiagnosticsBuffer.EVENT_PREVIOUS_CRASH)
        compose.onNodeWithText("刷新诊断摘要").performScrollTo().performClick()
        compose.onNodeWithText("诊断摘要已超过", substring = true).assertDoesNotExist()
        val toggle = compose.onNodeWithContentDescription("附带脱敏诊断摘要")
        toggle.assertIsNotEnabled().assertIsOff()
        compose.onNodeWithText("预览将发送的摘要").performScrollTo().performClick()
        compose.onNodeWithText("上次运行异常退出 1 次").performScrollTo().assertIsDisplayed()
        toggle.assertIsEnabled().assertIsOff().performScrollTo().performClick()
        buffer.recordEvent(AndroidDiagnosticsBuffer.EVENT_CATALOG_LOAD_FAILED)
        compose.onNodeWithText("刷新诊断摘要").performScrollTo().performClick()
        toggle.assertIsNotEnabled().assertIsOff()
        compose.onNodeWithText("上次运行异常退出 1 次").assertDoesNotExist()
        compose.onNodeWithText("预览将发送的摘要").performScrollTo().performClick()
        compose.onNodeWithText("上次运行异常退出 1 次、菜谱加载失败 1 次").assertExists()
        assertEquals(0, ticketPosts)
    }

    @Test
    fun summaryExplainsTheExactSnapshotAndCountsRepeatedEvents() {
        val buffer = AndroidDiagnosticsBuffer { 1_000_000L }
        buffer.recordEvent(AndroidDiagnosticsBuffer.EVENT_CATALOG_LOAD_FAILED, 980_000L)
        buffer.recordEvent(AndroidDiagnosticsBuffer.EVENT_CATALOG_LOAD_FAILED, 995_000L)
        buffer.recordEvent(AndroidDiagnosticsBuffer.EVENT_SYNC_FAILED)
        buffer.recordEvent(AndroidDiagnosticsBuffer.EVENT_SCENE_RENDER_FAILED)
        buffer.recordEvent(
            AndroidDiagnosticsBuffer.EVENT_NETWORK_FAILED,
            requestId = "123e4567-e89b-12d3-a456-426614174000",
            status = 503,
        )
        val json = requireNotNull(buffer.buildAttachmentJson("2.0.1", "3"))
        buffer.recordEvent(AndroidDiagnosticsBuffer.EVENT_PREVIOUS_CRASH)
        assertEquals("菜谱加载失败 2 次、同步失败 1 次、3D 场景渲染失败 1 次、网络请求失败 1 次", diagnosticSummary(json))
    }

    @Test
    fun expiryDuringTicketCreationKeepsReceiptWithoutUploading() {
        checkAttachmentFailure(Failure.EXPIRED_DURING_SUBMIT)
    }

    @Test
    fun expiredRetryClearsPendingAttachmentWithoutResubmittingTicket() {
        checkAttachmentFailure(Failure.EXPIRED_ON_RETRY)
    }

    @Test
    fun missingTicketIdExplainsWhyNoAttachmentWasSent() {
        checkAttachmentFailure(Failure.MISSING_TICKET)
    }

    private enum class Failure { EXPIRED_DURING_SUBMIT, EXPIRED_ON_RETRY, MISSING_TICKET }

    private fun checkAttachmentFailure(failure: Failure) {
        var now = 1_000_000L
        val buffer = AndroidDiagnosticsBuffer { now }
        buffer.recordEvent(AndroidDiagnosticsBuffer.EVENT_SYNC_FAILED)
        var tickets = 0
        var uploads = 0
        val client = SupportIssueClient(enabled = true, transport = SupportHttpTransport { url, _, _ ->
            when {
                url.endsWith("/guest") -> SupportHttpResponse(
                    200,
                    mapOf("Set-Cookie" to listOf("__Host-ylf-support-guest=g1; Secure")),
                    """{"kind":"guest","csrfToken":"c1"}""",
                )
                url.endsWith("/private-feedback") -> {
                    tickets++
                    if (failure == Failure.EXPIRED_DURING_SUBMIT) now += 900_001
                    val ticket = if (failure == Failure.MISSING_TICKET) "null" else "\"tk1\""
                    SupportHttpResponse(201, emptyMap(), """{"receipt":{"id":"r1","productId":"cook","ticketId":$ticket}}""")
                }
                url.endsWith("/diagnostics") -> {
                    uploads++
                    SupportHttpResponse(503, emptyMap(), "{}")
                }
                else -> error("Unexpected URL: $url")
            }
        })
        compose.setContent {
            CookTheme { AppIssueReportScreen(client, buffer, onOpenPrivacy = {}, onBack = {}) }
        }
        compose.onNodeWithTag("issue.description").performTextReplacement("同步失败后提交故障")
        compose.onNodeWithText("预览将发送的摘要").performScrollTo().performClick()
        compose.onNodeWithContentDescription("附带脱敏诊断摘要").performScrollTo().performClick()
        compose.onNodeWithTag("issue.submit").performScrollTo().performClick()
        val retryButton = compose.onNodeWithText("重试附带诊断摘要")
        if (failure == Failure.EXPIRED_ON_RETRY) {
            compose.waitForIdle()
            now += 900_001
            retryButton.performScrollTo().performClick()
        }
        val reason = if (failure == Failure.MISSING_TICKET) "未能获取工单编号" else "诊断摘要已过期"
        compose.onNodeWithText(reason, substring = true).performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("反馈编号：r1").assertExists()
        retryButton.assertDoesNotExist()
        assertEquals(1, tickets)
        assertEquals(if (failure == Failure.EXPIRED_ON_RETRY) 1 else 0, uploads)
    }
}

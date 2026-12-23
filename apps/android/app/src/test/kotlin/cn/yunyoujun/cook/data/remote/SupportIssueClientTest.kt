package cn.yunyoujun.cook.data.remote

import cn.yunyoujun.cook.data.local.AndroidDiagnosticsBuffer
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SupportIssueClientTest {
    @Test
    fun connectsGuestSubmitsIssueAndAttachesDiagnostics() = runBlocking {
        val calls = mutableListOf<Triple<String, Map<String, String>, String>>()
        val transport = SupportHttpTransport { url, headers, body ->
            calls.add(Triple(url, headers, body))
            when {
                url.endsWith("/api/v1/feedback/guest") -> SupportHttpResponse(
                    statusCode = 200,
                    headers = mapOf(
                        "Set-Cookie" to listOf("__Host-ylf-support-guest=guest-tok-1; Path=/; Secure; HttpOnly; SameSite=Lax"),
                    ),
                    bodyText = """{"kind":"guest","csrfToken":"csrf-123"}""",
                )
                url.endsWith("/api/v1/private-feedback") -> SupportHttpResponse(
                    statusCode = 201,
                    headers = emptyMap(),
                    bodyText = """{"receipt":{"id":"fb-1","productId":"cook","ticketId":"tkt_1","ticketUrl":"https://support.yunle.fun/tickets/tkt_1#access=secret_1"}}""",
                )
                url.endsWith("/api/v1/tickets/tkt_1/diagnostics") -> SupportHttpResponse(
                    statusCode = 200,
                    headers = emptyMap(),
                    bodyText = """{"ok":true}""",
                )
                else -> error("Unexpected URL: $url")
            }
        }

        val client = SupportIssueClient(version = "2.0.1", enabled = true, transport = transport)
        val access = client.connectGuest()
        assertEquals("csrf-123", access.csrfToken)
        assertEquals("__Host-ylf-support-guest=guest-tok-1", access.guestCookiePair)

        val receipt = client.submitIssue(
            description = "打开厨房工作台计时后发生闪退",
            contact = SupportFeedbackContact(SupportContactChannel.EMAIL, "me@example.com"),
            idempotencyKey = "idem_12345678",
            access = access,
        )
        assertEquals("fb-1", receipt.id)
        assertEquals("tkt_1", receipt.ticketId)
        assertEquals("https://support.yunle.fun/tickets/tkt_1#access=secret_1", receipt.ticketUrl)

        val buffer = AndroidDiagnosticsBuffer(crashMarkerFile = null) { 1_000_000L }
        buffer.recordEvent(AndroidDiagnosticsBuffer.EVENT_PREVIOUS_CRASH, timeMs = 990_000L)
        buffer.recordEvent("not.registered.code", timeMs = 995_000L)
        val diagJson = requireNotNull(buffer.buildAttachmentJson("2.0.1-debug", "3", nowMs = 1_000_000L))
        assertTrue(diagJson.contains(""""schema":1"""))
        assertTrue(diagJson.contains(""""version":"2.0.1""""))
        assertTrue(diagJson.contains("crash.previous_uncaught"))
        assertTrue(!diagJson.contains("not.registered.code"))
        assertTrue(!diagJson.contains("requestId"))

        client.attachDiagnostics(diagJson, requireNotNull(receipt.ticketId), access)

        assertEquals(3, calls.size)
        val submitHeaders = calls[1].second
        assertEquals("https://support.yunle.fun", submitHeaders["Origin"])
        assertEquals("__Host-ylf-support-guest=guest-tok-1", submitHeaders["Cookie"])
        assertEquals("csrf-123", submitHeaders["x-csrf-token"])
        assertEquals("idem_12345678", submitHeaders["idempotency-key"])
        val submitBody = Json.parseToJsonElement(calls[1].third).jsonObject
        assertEquals("cook", submitBody.getValue("productId").jsonPrimitive.content)
        assertEquals("problem", submitBody.getValue("category").jsonPrimitive.content)
        assertEquals("cook-android", submitBody.getValue("context").jsonObject.getValue("source").jsonPrimitive.content)
    }

    @Test
    fun rejectsForeignOrMalformedTicketUrls() {
        assertNull(
            SupportIssueClient.validateTicketUrl(
                SupportIssueReceipt("r1", "cook", "t1", "https://evil.example/tickets/t1"),
            ),
        )
        assertNull(
            SupportIssueClient.validateTicketUrl(
                SupportIssueReceipt("r1", "cook", "t1", "https://support.yunle.fun/tickets/other"),
            ),
        )
        assertNull(
            SupportIssueClient.validateTicketUrl(
                SupportIssueReceipt("r1", "cook", "t1", "https://support.yunle.fun/tickets/t1?x=1"),
            ),
        )
        assertNull(
            SupportIssueClient.validateTicketUrl(
                SupportIssueReceipt("r1", "cook", "t1", "https://support.yunle.fun/tickets/t1"),
            ),
        )
        assertNull(
            SupportIssueClient.validateTicketUrl(
                SupportIssueReceipt("r1", "cook", "t1", "https://support.yunle.fun/tickets/t1#other=abc"),
            ),
        )
        assertNotNull(
            SupportIssueClient.validateTicketUrl(
                SupportIssueReceipt("r1", "cook", "t1", "https://support.yunle.fun/tickets/t1#access=abc_123.def"),
            ),
        )
    }

    @Test
    fun diagnosticsBufferFiltersInvalidEventsAndEmptyAttachment() {
        val buffer = AndroidDiagnosticsBuffer(crashMarkerFile = null) { 500_000L }
        assertNull(buffer.buildAttachmentJson("2.0.1", "3", nowMs = 500_000L))
        buffer.recordEvent(AndroidDiagnosticsBuffer.EVENT_NETWORK_FAILED, timeMs = 490_000L, requestId = "bad", status = 500)
        assertTrue(buffer.recentEvents(500_000L).isEmpty())
        buffer.recordEvent(
            AndroidDiagnosticsBuffer.EVENT_NETWORK_FAILED,
            timeMs = 490_000L,
            requestId = "123e4567-e89b-12d3-a456-426614174000",
            status = 503,
        )
        assertEquals(1, buffer.recentEvents(500_000L).size)
    }

    @Test
    fun disabledClientRefusesToSendToProduction() = runBlocking {
        var called = false
        val client = SupportIssueClient(
            version = "2.0.1",
            enabled = false,
            transport = SupportHttpTransport { _, _, _ ->
                called = true
                error("Must not invoke transport when disabled")
            },
        )
        val result = runCatching { client.connectGuest() }
        assertTrue(result.exceptionOrNull() is SupportIssueException.Unavailable)
        assertTrue(!called)
    }
}

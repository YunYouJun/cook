package cn.yunyoujun.cook.data.remote

import android.content.Intent
import cn.yunyoujun.cook.platform.WeChatAuthorization
import cn.yunyoujun.cook.platform.WeChatAuthorization.ResponseStatus
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.assertNotEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class WeChatContractsTest {
    @Test
    fun oauthSignInUsesFormEncodedTokenEndpointExtractsJwtSubAndDecodesPreferredUsername() = runBlocking {
        val idToken = makeJwt("""{"sub":"user-1"}""")
        val transport = Transport(
            success("""{"access_token":"access-1","refresh_token":"refresh-1","id_token":"$idToken","expires_in":3600}"""),
            success("""{"sub":"user-1","preferred_username":"chef","status":"ACTIVE"}"""),
        )
        val service = YunlefunAccountService(transport)
        val signedIn = service.signIn(
            fields = mapOf(
                "grant_type" to "authorization_code",
                "client_id" to YunlefunSSO.CLIENT_ID,
                "redirect_uri" to YunlefunSSO.REDIRECT_URI,
                "code" to "code-1",
                "code_verifier" to "verifier-1",
                "resource" to YunlefunSSO.RESOURCE,
            ),
            deviceID = "saved-device",
        )
        assertEquals("user-1", signedIn.subject)
        assertEquals("access-1", signedIn.accessToken)
        assertEquals("refresh-1", signedIn.refreshToken)

        val account = service.account(signedIn)
        assertEquals("user-1", account.id)
        assertEquals("chef", account.displayName)

        val (tokenRequest, userinfoRequest) = transport.requests
        assertEquals(YunlefunAccountService.TOKEN_URL, tokenRequest.url)
        assertEquals("POST", tokenRequest.method)
        assertEquals("application/x-www-form-urlencoded", tokenRequest.headers["Content-Type"])
        assertEquals("saved-device", tokenRequest.headers["x-device-id"])
        assertNull(tokenRequest.headers["Authorization"])
        val form = requireNotNull(YunlefunSSO.parseQueryParams(tokenRequest.rawBody))
        assertEquals("authorization_code", form["grant_type"])
        assertEquals("code-1", form["code"])

        assertEquals(YunlefunAccountService.USERINFO_URL, userinfoRequest.url)
        assertEquals("GET", userinfoRequest.method)
        assertEquals("Bearer access-1", userinfoRequest.headers["Authorization"])
        assertEquals("saved-device", userinfoRequest.headers["x-device-id"])
    }

    @Test
    fun oauthRefreshPreservesRefreshTokenWhenOmittedAndRejectsSubjectMismatch() = runBlocking {
        val accessJwt = makeJwt("""{"sub":"user-1"}""")
        val service = YunlefunAccountService(
            Transport(
                success("""{"access_token":"$accessJwt","expires_in":3600}"""),
                success("""{"access_token":"other","refresh_token":"r2","sub":"other-user","expires_in":3600}"""),
            ),
        )
        val credential = YunlefunCredential("access-0", "refresh-0", "user-1", Long.MAX_VALUE, "dev-1")
        val refreshed = service.refresh(credential)
        assertEquals(accessJwt, refreshed.accessToken)
        assertEquals("refresh-0", refreshed.refreshToken)
        assertEquals("user-1", refreshed.subject)

        val mismatch = runCatching { service.refresh(refreshed) }.exceptionOrNull()
        assertTrue(mismatch is YunlefunAccountException.ExpiredSession)
    }

    @Test
    fun oauthSignOutRevokesRefreshTokenAndDisabledLegacyPathsMakeNoRequests() = runBlocking {
        val transport = Transport(success("{}"))
        val service = YunlefunAccountService(transport)
        val credential = YunlefunCredential("access-0", "refresh-0", "user-1", Long.MAX_VALUE, "dev-1")
        service.signOut(credential)
        val revokeRequest = transport.requests.single()
        assertEquals(YunlefunAccountService.REVOKE_URL, revokeRequest.url)
        assertEquals("POST", revokeRequest.method)
        val form = requireNotNull(YunlefunSSO.parseQueryParams(revokeRequest.rawBody))
        assertEquals("refresh-0", form["token"])
        assertEquals(YunlefunSSO.CLIENT_ID, form["client_id"])

        val unusedTransport = Transport()
        val offlineService = YunlefunAccountService(unusedTransport)
        assertFalse(offlineService.supportsWeChatAccount)
        assertFalse(offlineService.supportsWebAccountHandoff)
        assertFalse(offlineService.supportsAccountWebHandoff())
        assertTrue(runCatching { offlineService.approveAccountWebHandoff(emptyMap(), credential) }.exceptionOrNull() is YunlefunAccountException.Unavailable)
        assertTrue(runCatching { offlineService.signInWithWeChat("code", "dev") }.exceptionOrNull() is WeChatAccountException)
        assertTrue(runCatching { offlineService.bindWeChat("code", credential) }.exceptionOrNull() is WeChatAccountException)
        assertTrue(runCatching { offlineService.sendWeChatSignupSms("13900000000", null, "dev") }.exceptionOrNull() is WeChatAccountException)
        assertTrue(unusedTransport.requests.isEmpty())

        val revoke405Service = YunlefunAccountService(
            Transport(
                HttpResponsePayload(404, """{"error":"not_found"}"""),
                HttpResponsePayload(405, """{"error":"method_not_allowed"}"""),
            ),
        )
        revoke405Service.signOut(credential)
        revoke405Service.signOut(credential)
    }

    @Test
    fun authorizationRejectsUnsolicitedReplayMismatchedAndExpiredCallbacks() = runBlocking {
        var clock = 500L
        val driver = Driver()
        val authorization = WeChatAuthorization(driver, { clock }, Dispatchers.Unconfined)
        authorization.handle(Intent())
        assertEquals(0, driver.handled)

        val first = async(start = CoroutineStart.UNDISPATCHED) { authorization.authorize() }
        val firstState = driver.state
        driver.response = Triple(ResponseStatus.AUTHORIZED, "wrong-state", "wrong-code")
        authorization.handle(Intent())
        assertFalse(first.isCompleted)
        driver.response = Triple(ResponseStatus.AUTHORIZED, firstState, "correct-code")
        authorization.handle(Intent())
        assertEquals("correct-code", first.await())

        val second = async(start = CoroutineStart.UNDISPATCHED) { authorization.authorize() }
        assertNotEquals(firstState, driver.state)
        authorization.handle(Intent())
        assertFalse(second.isCompleted)
        driver.response = Triple(ResponseStatus.CANCELLED, driver.state, null)
        authorization.handle(Intent())
        assertNull(second.await())

        val expired = async(start = CoroutineStart.UNDISPATCHED) { runCatching { authorization.authorize() } }
        clock += 180_000L
        driver.response = Triple(ResponseStatus.AUTHORIZED, driver.state, "too-late")
        authorization.handle(Intent())
        val failure = expired.await().exceptionOrNull() as WeChatAccountException
        assertEquals(WeChatAccountException.Reason.AUTHORIZATION_FAILED, failure.reason)

        val abandoned = async(start = CoroutineStart.UNDISPATCHED) { authorization.authorize() }
        abandoned.cancelAndJoin()
        val previousHandled = driver.handled
        authorization.handle(Intent())
        assertEquals(previousHandled, driver.handled)

        val cancelled = async(start = CoroutineStart.UNDISPATCHED) { authorization.authorize() }
        assertTrue(authorization.isAwaiting)
        cancelled.cancelAndJoin()
        assertTrue(cancelled.isCancelled)
        assertFalse(authorization.isAwaiting)
    }

    @Test
    fun returningToTheAppEndsAnUnavailableOrExpiredAuthorization() = runBlocking {
        var clock = 500L
        val driver = Driver()
        val authorization = WeChatAuthorization(driver, { clock }, Dispatchers.Unconfined)
        val first = async(start = CoroutineStart.UNDISPATCHED) { runCatching { authorization.authorize() } }
        val firstState = driver.state
        authorization.onForeground()
        assertFalse(first.isCompleted)

        driver.installed = false
        authorization.onForeground()
        val unavailable = withTimeout(1_000) { first.await() }.exceptionOrNull() as WeChatAccountException
        assertEquals(WeChatAccountException.Reason.UNAVAILABLE, unavailable.reason)
        assertFalse(authorization.isAwaiting)

        driver.installed = true
        val second = async(start = CoroutineStart.UNDISPATCHED) { runCatching { authorization.authorize() } }
        driver.response = Triple(ResponseStatus.AUTHORIZED, firstState, "old-code")
        authorization.handle(Intent())
        clock += 179_999L
        authorization.onForeground()
        assertFalse(second.isCompleted)
        clock++
        authorization.onForeground()
        val expired = withTimeout(1_000) { second.await() }.exceptionOrNull() as WeChatAccountException
        assertEquals(WeChatAccountException.Reason.AUTHORIZATION_FAILED, expired.reason)
        assertFalse(authorization.isAwaiting)

        val next = async(start = CoroutineStart.UNDISPATCHED) { authorization.authorize() }
        driver.response = Triple(ResponseStatus.AUTHORIZED, driver.state, "current-code")
        authorization.handle(Intent())
        authorization.onForeground()
        assertEquals("current-code", withTimeout(1_000) { next.await() })
    }

    @Test
    fun matchingCallbackCannotCompleteAuthorizationWhenWeChatWasDisabledWhileAway() = runBlocking {
        val driver = Driver()
        val authorization = WeChatAuthorization(driver, dispatcher = Dispatchers.Unconfined)
        val waiting = async(start = CoroutineStart.UNDISPATCHED) { runCatching { authorization.authorize() } }
        val oldState = driver.state
        driver.installed = false
        driver.response = Triple(ResponseStatus.AUTHORIZED, oldState, "code-before-resume")
        authorization.handle(Intent())
        val failure = withTimeout(1_000) { waiting.await() }.exceptionOrNull() as? WeChatAccountException
        assertEquals(WeChatAccountException.Reason.UNAVAILABLE, failure?.reason)
        assertFalse(authorization.isAwaiting)

        driver.installed = true
        val next = async(start = CoroutineStart.UNDISPATCHED) { authorization.authorize() }
        authorization.handle(Intent())
        assertFalse(next.isCompleted)
        driver.response = Triple(ResponseStatus.AUTHORIZED, driver.state, "new-code")
        authorization.handle(Intent())
        assertEquals("new-code", withTimeout(1_000) { next.await() })
    }

    private class Driver : WeChatAuthorization.Driver {
        lateinit var state: String
        var installed = true
        var handled = 0
        var response = Triple<ResponseStatus, String?, String?>(ResponseStatus.AUTHORIZED, null, null)
        override fun isInstalled() = installed
        override fun send(state: String): Boolean {
            this.state = state
            return true
        }
        override fun handle(intent: Intent, onResponse: (ResponseStatus, String?, String?) -> Unit) {
            handled++
            onResponse(response.first, response.second, response.third)
        }
    }

    private class Transport(vararg responses: HttpResponsePayload) : HttpTransport {
        private val responses = ArrayDeque(responses.toList())
        val requests = mutableListOf<Request>()
        data class Request(val method: String, val url: String, val headers: Map<String, String>, val rawBody: String?)
        override suspend fun request(
            method: String,
            url: String,
            headers: Map<String, String>,
            jsonBody: String?,
            maxResponseBytes: Int,
            connectTimeoutMs: Int,
            readTimeoutMs: Int,
        ): HttpResponsePayload {
            requests.add(Request(method, url, headers, jsonBody))
            return responses.removeFirst()
        }
    }

    private companion object {
        fun success(body: String) = HttpResponsePayload(200, body)
        fun makeJwt(payloadJson: String): String {
            val header = YunlefunSSO.encodeBase64Url("""{"alg":"EdDSA","typ":"JWT"}""".toByteArray())
            val payload = YunlefunSSO.encodeBase64Url(payloadJson.toByteArray())
            return "$header.$payload.sig"
        }
    }
}

package cn.yunyoujun.cook.data.remote

import android.app.Application
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import cn.yunyoujun.cook.BuildConfig
import cn.yunyoujun.cook.data.local.AndroidKeystoreVault
import cn.yunyoujun.cook.data.local.CookDatabase
import cn.yunyoujun.cook.data.local.SecretVault
import cn.yunyoujun.cook.platform.canOpenWebMembershipCheckout
import com.google.crypto.tink.Aead
import com.google.crypto.tink.KeysetHandle
import com.google.crypto.tink.RegistryConfiguration
import com.google.crypto.tink.aead.AeadConfig
import com.google.crypto.tink.aead.PredefinedAeadParameters
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File
import java.util.concurrent.atomic.AtomicInteger

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class AccountWebHandoffTest {
    @get:Rule
    val temporaryFolder = TemporaryFolder()

    private val credential = YunlefunCredential("fixture-access", "fixture-refresh", "fixture-user", Long.MAX_VALUE, "fixture-device")
    private val binding = "b".repeat(43)

    @Test
    fun callbackBindsTheExactRequestAndExpiresAfter45Seconds() {
        val verifier = "a".repeat(43)
        val handoff = YunlefunAccountWebHandoff(startedAtMs = 100, verifier = verifier)
        val request = YunlefunSSO.sha256Base64Url(verifier.toByteArray())
        assertEquals("${YunlefunAccountWebHandoff.ENDPOINT}?request=$request&transport=browser", handoff.startUrl)
        assertFalse(handoff.startUrl.contains(verifier))
        val callback = "${YunlefunSSO.REDIRECT_URI}#cook_handoff=$request.$binding"
        val result = handoff.complete(callback, nowMs = 45_099)
        assertEquals("${YunlefunAccountWebHandoff.ISSUER_ORIGIN}/auth/cook-account?request=$request&binding=$binding", result.url)
        assertEquals(verifier, result.approval["verifier"])
        assertFalse(result.url.contains(verifier))
        for (bad in listOf(
            callback.replace("#", "?next=/my#"),
            callback.replace("cook.yunyoujun.cn", "other.example"),
            callback.replace(request, "x".repeat(43)),
            callback.replace("#cook_handoff=", "#ylf_sso="),
            "$callback.extra",
        )) {
            assertTrue(runCatching { handoff.complete(bad, nowMs = 101) }.exceptionOrNull()
                is YunlefunAccountException.InvalidWebsiteCallback)
        }
        assertTrue(runCatching { handoff.complete(callback, nowMs = 45_100) }.exceptionOrNull()
            is YunlefunAccountException.InvalidWebsiteCallback)
    }

    @Test
    fun unavailableHandoffPreventsCheckoutWithoutChangingOrdinaryAccountSettings() = runBlocking {
        val requests = AtomicInteger()
        val transport = object : HttpTransport {
            override suspend fun request(
                method: String,
                url: String,
                headers: Map<String, String>,
                jsonBody: String?,
                maxResponseBytes: Int,
                connectTimeoutMs: Int,
                readTimeoutMs: Int,
            ): HttpResponsePayload {
                requests.incrementAndGet()
                return HttpResponsePayload(200, "{}")
            }
        }
        val app = ApplicationProvider.getApplicationContext<Application>()
        val database = Room.inMemoryDatabaseBuilder(app, CookDatabase::class.java).build()
        try {
            AeadConfig.register()
            val aead = KeysetHandle.generateNew(PredefinedAeadParameters.AES256_GCM)
                .getPrimitive(RegistryConfiguration.get(), Aead::class.java)
            val vault: SecretVault = AndroidKeystoreVault(File(temporaryFolder.newFolder(), "vault.enc")) { aead }
            vault.writeSecret(AndroidKeystoreVault.KEY_YUNLEFUN_SESSION_JSON, Json.encodeToString(credential))
            val sessions = YunlefunSessionManager(
                vault = vault,
                database = database,
                accountService = YunlefunAccountService(transport),
                membershipService = MembershipService(transport),
                networkChanges = emptyFlow(),
            )
            sessions.awaitInitialHydration()

            assertTrue(runCatching {
                sessions.prepareAccountWebsite(AccountWebsitePurpose.MEMBERSHIP_PURCHASE)
            }.exceptionOrNull() is YunlefunAccountException.CheckoutUnavailable)
            assertNull(sessions.state.value.pendingWebsitePurpose)
            var openedUrl: String? = null
            sessions.launchAccountWebsite(
                sessions.prepareAccountWebsite(AccountWebsitePurpose.ACCOUNT_SETTINGS),
            ) { openedUrl = it }
            assertEquals(YunlefunAccountWebHandoff.SETTINGS_URL, openedUrl)
            assertEquals(0, requests.get())
        } finally {
            database.close()
        }
    }

    @Test
    fun staleMembershipReplyCannotRestoreEntitlementAfterSigningOut() = runBlocking {
        val requestStarted = CompletableDeferred<Unit>()
        val releaseRequest = CompletableDeferred<Unit>()
        val transport = object : HttpTransport {
            override suspend fun request(
                method: String,
                url: String,
                headers: Map<String, String>,
                jsonBody: String?,
                maxResponseBytes: Int,
                connectTimeoutMs: Int,
                readTimeoutMs: Int,
            ): HttpResponsePayload = when (url) {
                MembershipService.ACCOUNT_ME_URL -> {
                    requestStarted.complete(Unit)
                    releaseRequest.await()
                    HttpResponsePayload(200, """{"membership":{"isActive":false,"expireAt":null}}""")
                }
                YunlefunAccountService.USERINFO_URL ->
                    HttpResponsePayload(200, """{"sub":"${credential.subject}","status":"ACTIVE"}""")
                YunlefunAccountService.REVOKE_URL -> HttpResponsePayload(200, "{}")
                else -> error("Unexpected endpoint $url")
            }
        }
        val app = ApplicationProvider.getApplicationContext<Application>()
        val database = Room.inMemoryDatabaseBuilder(app, CookDatabase::class.java).build()
        try {
            AeadConfig.register()
            val aead = KeysetHandle.generateNew(PredefinedAeadParameters.AES256_GCM)
                .getPrimitive(RegistryConfiguration.get(), Aead::class.java)
            val vault: SecretVault = AndroidKeystoreVault(File(temporaryFolder.newFolder(), "vault.enc")) { aead }
            vault.writeSecret(AndroidKeystoreVault.KEY_YUNLEFUN_SESSION_JSON, Json.encodeToString(credential))
            val sessions = YunlefunSessionManager(
                vault = vault,
                database = database,
                accountService = YunlefunAccountService(transport),
                membershipService = MembershipService(transport),
                networkChanges = emptyFlow(),
            )
            sessions.awaitInitialHydration()
            val result = async { runCatching { sessions.checkMembership(MembershipCheckReason.RESTORE) } }
            requestStarted.await()
            sessions.signOut()
            releaseRequest.complete(Unit)
            assertTrue(result.await().exceptionOrNull() is kotlinx.coroutines.CancellationException)
            assertNull(sessions.state.value.entitlement)
            assertFalse(sessions.state.value.isCheckingMembership)
        } finally {
            releaseRequest.complete(Unit)
            database.close()
        }
    }

    @Test
    fun onlyDirectBuildsWithoutPlayAsInstallSourceExposeWebCheckout() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val packages = shadowOf(app.packageManager)
        packages.setInstallSourceInfo(app.packageName, "com.android.shell", "com.android.shell")
        assertEquals(BuildConfig.COOK_WEB_MEMBERSHIP_CHECKOUT, app.canOpenWebMembershipCheckout())
        packages.setInstallSourceInfo(app.packageName, "com.android.shell", "com.android.vending")
        assertFalse(app.canOpenWebMembershipCheckout())
        packages.setInstallSourceInfo(app.packageName, "com.android.vending", "com.android.shell")
        assertFalse(app.canOpenWebMembershipCheckout())
    }

    @Test
    fun membershipServiceMapsLoginRequiredAndEnforcesLedgerEnvironment() = runBlocking {
        val loginRequired = MembershipService(object : HttpTransport {
            override suspend fun request(
                method: String,
                url: String,
                headers: Map<String, String>,
                jsonBody: String?,
                maxResponseBytes: Int,
                connectTimeoutMs: Int,
                readTimeoutMs: Int,
            ): HttpResponsePayload {
                assertEquals(MembershipService.ACCOUNT_ME_URL, url)
                assertEquals("GET", method)
                return HttpResponsePayload(200, """{"code":"login_required"}""")
            }
        })
        assertTrue(runCatching { loginRequired.queryEntitlement(credential) }.exceptionOrNull()
            is YunlefunAccountException.ExpiredSession)

        val mismatchedLane = MembershipService(object : HttpTransport {
            override suspend fun request(
                method: String,
                url: String,
                headers: Map<String, String>,
                jsonBody: String?,
                maxResponseBytes: Int,
                connectTimeoutMs: Int,
                readTimeoutMs: Int,
            ): HttpResponsePayload = HttpResponsePayload(
                200,
                """{"ledgerEnvironment":"Sandbox","membership":{"isActive":true,"expireAt":${credential.expiresAtEpochMs}}}""",
            )
        }, sandbox = false)
        assertTrue(runCatching { mismatchedLane.queryEntitlement(credential) }.exceptionOrNull()
            is YunlefunAccountException.InvalidResponse)

        val redacted = credential.toString()
        assertFalse(redacted.contains(credential.accessToken))
        assertFalse(redacted.contains(credential.refreshToken))
    }
}

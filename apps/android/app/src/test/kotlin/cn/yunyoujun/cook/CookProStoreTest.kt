package cn.yunyoujun.cook

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import cn.yunyoujun.cook.platform.CookProBillingClient
import cn.yunyoujun.cook.platform.CookProOwnershipQuery
import cn.yunyoujun.cook.platform.CookProPersistence
import cn.yunyoujun.cook.platform.CookProProductOffer
import cn.yunyoujun.cook.platform.CookProPurchaseResult
import cn.yunyoujun.cook.platform.CookProStore
import cn.yunyoujun.cook.ui.screens.CookProPaywallScreen
import cn.yunyoujun.cook.ui.theme.CookTheme
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class CookProStoreTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private class FakePersistence(var owned: Boolean = false) : CookProPersistence {
        override fun readLifetimeOwned(): Boolean = owned
        override fun writeLifetimeOwned(owned: Boolean) {
            this.owned = owned
        }
    }

    private class FakeBilling(
        var ownership: CookProOwnershipQuery = CookProOwnershipQuery.NotOwned,
        var offer: CookProProductOffer? = CookProProductOffer("fun.yunle.cook.pro_lifetime", "Cook Pro", "¥28.00"),
        var purchaseResult: CookProPurchaseResult = CookProPurchaseResult.Purchased(acknowledged = true),
        var onPurchase: (suspend (String?) -> CookProPurchaseResult)? = null,
        var onQueryOwned: (suspend () -> CookProOwnershipQuery)? = null,
    ) : CookProBillingClient {
        override suspend fun queryOffer(): CookProProductOffer? = offer
        override suspend fun queryOwnedLifetime(): CookProOwnershipQuery = onQueryOwned?.invoke() ?: ownership
        override suspend fun purchaseLifetime(
            activity: ComponentActivity,
            expectedFormattedPrice: String?,
        ): CookProPurchaseResult {
            val custom = onPurchase
            if (custom != null) return custom(expectedFormattedPrice)
            if (purchaseResult is CookProPurchaseResult.Purchased && ownership is CookProOwnershipQuery.NotOwned) {
                ownership = CookProOwnershipQuery.Owned(
                    acknowledged = (purchaseResult as CookProPurchaseResult.Purchased).acknowledged,
                )
            }
            return purchaseResult
        }
    }

    @Test
    fun disabledStoreAllowsEverythingWithoutBlocking() = runBlocking {
        val billing = FakeBilling()
        val persistence = FakePersistence(owned = false)
        val store = CookProStore(storeEnabled = false, billing = billing, persistence = persistence)
        assertTrue(store.state.value.canAddFridgeItem(99, hasActiveMembership = false))
        assertTrue(store.state.value.canAddPrivateRecipe(99, hasActiveMembership = false))
        assertTrue(store.state.value.canOpenSpecialShowcase(99, hasActiveMembership = false))
        store.loadOfferAndRefresh()
        assertFalse(store.state.value.hasProLifetime)
    }

    @Test
    fun enabledStoreEnforcesLimitsUnlocksOnPurchaseAndRestores() = runBlocking {
        val billing = FakeBilling()
        val persistence = FakePersistence(owned = false)
        val store = CookProStore(storeEnabled = true, billing = billing, persistence = persistence)

        assertFalse(store.state.value.canAddFridgeItem(12, hasActiveMembership = false))
        assertTrue(store.state.value.canAddFridgeItem(12, hasActiveMembership = true))
        assertFalse(store.state.value.canAddPrivateRecipe(3, hasActiveMembership = false))
        assertFalse(store.state.value.canOpenSpecialShowcase(1, hasActiveMembership = false))

        store.loadOfferAndRefresh()
        store.purchase(compose.activity)
        assertTrue(store.state.value.hasProLifetime)
        assertTrue(persistence.owned)
        assertTrue(store.state.value.canAddFridgeItem(99, hasActiveMembership = false))

        val restoredPersistence = FakePersistence(owned = false)
        val restoredBilling = FakeBilling(ownership = CookProOwnershipQuery.Owned(acknowledged = true))
        val restoredStore = CookProStore(storeEnabled = true, billing = restoredBilling, persistence = restoredPersistence)
        restoredStore.restorePurchases()
        assertTrue(restoredStore.state.value.hasProLifetime)
        assertTrue(restoredPersistence.owned)
    }

    @Test
    fun reconcilesRefundsOfflineOutagesAndUnacknowledgedRetries() = runBlocking {
        val billing = FakeBilling(ownership = CookProOwnershipQuery.Owned(acknowledged = false))
        val persistence = FakePersistence(owned = false)
        val store = CookProStore(storeEnabled = true, billing = billing, persistence = persistence)

        store.reconcileOnForeground()
        assertTrue(store.state.value.hasProLifetime)
        assertTrue(store.state.value.needsAcknowledgementRetry)

        billing.ownership = CookProOwnershipQuery.Unavailable
        store.reconcileOnForeground()
        assertTrue(store.state.value.hasProLifetime)
        assertTrue(persistence.owned)

        billing.ownership = CookProOwnershipQuery.Owned(acknowledged = true)
        store.reconcileOnForeground()
        assertTrue(store.state.value.hasProLifetime)
        assertFalse(store.state.value.needsAcknowledgementRetry)

        billing.ownership = CookProOwnershipQuery.NotOwned
        store.reconcileOnForeground()
        assertFalse(store.state.value.hasProLifetime)
        assertFalse(persistence.owned)
    }

    @Test
    fun doesNotGrantLifetimeWhenPurchaseFails() = runBlocking {
        val billing = FakeBilling(
            ownership = CookProOwnershipQuery.NotOwned,
            onPurchase = { CookProPurchaseResult.Failed("未能核验到有效的购买记录，请稍后点「恢复购买」。") },
        )
        val persistence = FakePersistence(owned = false)
        val store = CookProStore(storeEnabled = true, billing = billing, persistence = persistence)
        store.purchase(compose.activity)
        assertFalse(store.state.value.hasProLifetime)
        assertFalse(persistence.owned)
    }

    @Test
    fun unacknowledgedPurchaseGrantsLifetimeAndMarksRetry() = runBlocking {
        val billing = FakeBilling(
            ownership = CookProOwnershipQuery.NotOwned,
            onPurchase = { CookProPurchaseResult.Purchased(acknowledged = false) },
        )
        val persistence = FakePersistence(owned = false)
        val store = CookProStore(storeEnabled = true, billing = billing, persistence = persistence)
        store.purchase(compose.activity)
        assertTrue(store.state.value.hasProLifetime)
        assertTrue(store.state.value.needsAcknowledgementRetry)
        assertTrue(persistence.owned)
        assertEquals("购买已收到，正在等待商店最终确认。", store.state.value.statusMessage)
    }

    @Test
    fun priceChangedUpdatesOfferWithoutGrantingLifetime() = runBlocking {
        val updated = CookProProductOffer("fun.yunle.cook.pro_lifetime", "Cook Pro", "¥38.00")
        var receivedExpectedPrice: String? = null
        val billing = FakeBilling(
            onPurchase = { expected ->
                receivedExpectedPrice = expected
                CookProPurchaseResult.PriceChanged(updated)
            },
        )
        val persistence = FakePersistence(owned = false)
        val store = CookProStore(storeEnabled = true, billing = billing, persistence = persistence)
        store.loadOfferAndRefresh()
        store.purchase(compose.activity)
        assertEquals("¥28.00", receivedExpectedPrice)
        assertEquals(updated, store.state.value.offer)
        assertFalse(store.state.value.hasProLifetime)
        assertFalse(persistence.owned)
        assertEquals("商店价格已更新为 ¥38.00，请确认后重试。", store.state.value.errorMessage)
    }

    @Test
    fun serializesForegroundReconcileAndPurchaseSoStaleNotOwnedDoesNotOverwritePurchase() = runBlocking {
        val reconcileStarted = CompletableDeferred<Unit>()
        val releaseReconcile = CompletableDeferred<Unit>()
        val billing = FakeBilling(
            ownership = CookProOwnershipQuery.NotOwned,
            onQueryOwned = {
                reconcileStarted.complete(Unit)
                releaseReconcile.await()
                CookProOwnershipQuery.NotOwned
            },
            onPurchase = { CookProPurchaseResult.Purchased(acknowledged = true) },
        )
        val persistence = FakePersistence(owned = false)
        val store = CookProStore(storeEnabled = true, billing = billing, persistence = persistence)

        val reconcileJob = launch { store.reconcileOnForeground() }
        reconcileStarted.await()
        val purchaseJob = launch { store.purchase(compose.activity) }
        releaseReconcile.complete(Unit)
        reconcileJob.join()
        purchaseJob.join()

        assertTrue(store.state.value.hasProLifetime)
        assertTrue(persistence.owned)
    }

    @Test
    fun clearsBusyStateWhenPurchaseCoroutineIsCancelled() = runBlocking {
        val started = CompletableDeferred<Unit>()
        val gate = CompletableDeferred<CookProPurchaseResult>()
        val billing = FakeBilling(onPurchase = {
            started.complete(Unit)
            gate.await()
        })
        val store = CookProStore(storeEnabled = true, billing = billing, persistence = FakePersistence())
        val job = launch { store.purchase(compose.activity) }
        started.await()
        assertTrue(store.state.value.busy)
        job.cancel()
        job.join()
        assertFalse(store.state.value.busy)
    }

    @Test
    fun paywallDisplaysOfferAndUnlocksAfterPurchase() {
        val store = CookProStore(
            storeEnabled = true,
            billing = FakeBilling(),
            persistence = FakePersistence(owned = false),
        )
        compose.setContent {
            CookTheme {
                CookProPaywallScreen(
                    store = store,
                    hasActiveMembership = false,
                    onBack = {},
                    onOpenPrivacy = {},
                    onOpenTerms = {},
                )
            }
        }
        compose.onNodeWithText("立即买断 · ¥28.00").assertIsDisplayed().assertIsEnabled().performClick()
        compose.onNodeWithText("已解锁 Cook Pro 永久买断。").assertIsDisplayed()
        compose.onNodeWithText("已买断，永久解锁全部本机进阶权益").assertIsDisplayed()
    }
}

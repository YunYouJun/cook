package cn.yunyoujun.cook.platform

import android.content.Context
import androidx.activity.ComponentActivity
import cn.yunyoujun.cook.core.pro.CookEntitlementPolicy
import cn.yunyoujun.cook.core.pro.CookProProductId
import cn.yunyoujun.cook.core.pro.CookProSnapshot
import com.android.billingclient.api.AcknowledgePurchaseParams
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

internal data class CookProProductOffer(
    val productId: String,
    val title: String,
    val formattedPrice: String,
)

internal sealed interface CookProOwnershipQuery {
    data class Owned(val acknowledged: Boolean) : CookProOwnershipQuery
    data object NotOwned : CookProOwnershipQuery
    data object Unavailable : CookProOwnershipQuery
}

internal sealed interface CookProPurchaseResult {
    data class Purchased(val acknowledged: Boolean) : CookProPurchaseResult
    data class PriceChanged(val updatedOffer: CookProProductOffer) : CookProPurchaseResult
    data object Cancelled : CookProPurchaseResult
    data object Pending : CookProPurchaseResult
    data class Failed(val message: String) : CookProPurchaseResult
}

internal interface CookProBillingClient {
    suspend fun queryOffer(): CookProProductOffer?
    suspend fun queryOwnedLifetime(): CookProOwnershipQuery
    suspend fun purchaseLifetime(
        activity: ComponentActivity,
        expectedFormattedPrice: String? = null,
    ): CookProPurchaseResult
}

internal data class CookProUiState(
    val storeEnabled: Boolean = false,
    val hasProLifetime: Boolean = false,
    val needsAcknowledgementRetry: Boolean = false,
    val offer: CookProProductOffer? = null,
    val loadingOffer: Boolean = false,
    val busy: Boolean = false,
    val statusMessage: String? = null,
    val errorMessage: String? = null,
) {
    fun snapshot(hasActiveMembership: Boolean): CookProSnapshot =
        CookProSnapshot(hasProLifetime = hasProLifetime, hasActiveMembership = hasActiveMembership)

    fun hasProAccess(hasActiveMembership: Boolean): Boolean =
        !storeEnabled || snapshot(hasActiveMembership).hasProAccess

    fun canAddFridgeItem(currentInStockCount: Int, hasActiveMembership: Boolean): Boolean =
        !storeEnabled || CookEntitlementPolicy.canAddFridgeItem(currentInStockCount, hasProAccess(hasActiveMembership))

    fun canAddFridgeItems(currentInStockCount: Int, addingCount: Int, hasActiveMembership: Boolean): Boolean =
        !storeEnabled || CookEntitlementPolicy.canAddFridgeItems(currentInStockCount, addingCount, hasProAccess(hasActiveMembership))

    fun canAddPrivateRecipe(currentCount: Int, hasActiveMembership: Boolean): Boolean =
        !storeEnabled || CookEntitlementPolicy.canAddPrivateRecipe(currentCount, hasProAccess(hasActiveMembership))

    fun canOpenSpecialShowcase(index: Int, hasActiveMembership: Boolean): Boolean =
        !storeEnabled || CookEntitlementPolicy.canOpenSpecialShowcase(index, hasProAccess(hasActiveMembership))
}

internal interface CookProPersistence {
    fun readLifetimeOwned(): Boolean
    fun writeLifetimeOwned(owned: Boolean)
}

internal class SharedPrefsCookProPersistence(context: Context) : CookProPersistence {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    override fun readLifetimeOwned(): Boolean = prefs.getBoolean(KEY_PRO_LIFETIME, false)
    override fun writeLifetimeOwned(owned: Boolean) {
        prefs.edit().putBoolean(KEY_PRO_LIFETIME, owned).apply()
    }

    companion object {
        private const val PREFS_NAME = "cook_pro_state"
        private const val KEY_PRO_LIFETIME = "pro_lifetime_owned"
    }
}

internal class CookProStore(
    val storeEnabled: Boolean,
    private val billing: CookProBillingClient,
    private val persistence: CookProPersistence,
) {
    private val billingMutex = Mutex()
    private val _state = MutableStateFlow(
        CookProUiState(
            storeEnabled = storeEnabled,
            hasProLifetime = storeEnabled && persistence.readLifetimeOwned(),
        ),
    )
    val state: StateFlow<CookProUiState> = _state.asStateFlow()

    private fun applyOwnershipQuery(result: CookProOwnershipQuery) {
        when (result) {
            is CookProOwnershipQuery.Owned -> {
                persistence.writeLifetimeOwned(true)
                _state.value = _state.value.copy(
                    hasProLifetime = true,
                    needsAcknowledgementRetry = !result.acknowledged,
                )
            }
            CookProOwnershipQuery.NotOwned -> {
                persistence.writeLifetimeOwned(false)
                _state.value = _state.value.copy(
                    hasProLifetime = false,
                    needsAcknowledgementRetry = false,
                )
            }
            CookProOwnershipQuery.Unavailable -> Unit
        }
    }

    suspend fun reconcileOnForeground() {
        if (!storeEnabled) return
        try {
            billingMutex.withLock {
                val ownership = billing.queryOwnedLifetime()
                applyOwnershipQuery(ownership)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Keep existing cached access when store inventory cannot be checked.
        }
    }

    suspend fun loadOfferAndRefresh() {
        if (!storeEnabled) return
        _state.value = _state.value.copy(loadingOffer = true, errorMessage = null)
        try {
            billingMutex.withLock {
                applyOwnershipQuery(billing.queryOwnedLifetime())
                val offer = billing.queryOffer()
                _state.value = _state.value.copy(offer = offer)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            _state.value = _state.value.copy(
                errorMessage = "暂时无法读取商店价格，请稍后重试。",
            )
        } finally {
            _state.value = _state.value.copy(loadingOffer = false)
        }
    }

    suspend fun purchase(activity: ComponentActivity) {
        if (!storeEnabled || _state.value.busy) return
        _state.value = _state.value.copy(busy = true, statusMessage = null, errorMessage = null)
        try {
            billingMutex.withLock {
                val expectedPrice = _state.value.offer?.formattedPrice
                when (val result = billing.purchaseLifetime(activity, expectedPrice)) {
                    is CookProPurchaseResult.Purchased -> {
                        applyOwnershipQuery(CookProOwnershipQuery.Owned(result.acknowledged))
                        _state.value = _state.value.copy(
                            statusMessage = if (result.acknowledged) {
                                "已解锁 Cook Pro 永久买断。"
                            } else {
                                "购买已收到，正在等待商店最终确认。"
                            },
                        )
                    }
                    is CookProPurchaseResult.PriceChanged -> {
                        _state.value = _state.value.copy(
                            offer = result.updatedOffer,
                            errorMessage = "商店价格已更新为 ${result.updatedOffer.formattedPrice}，请确认后重试。",
                        )
                    }
                    CookProPurchaseResult.Cancelled -> Unit
                    CookProPurchaseResult.Pending -> {
                        _state.value = _state.value.copy(
                            statusMessage = "付款处理中，完成后可在当前页面点「恢复购买」。",
                        )
                    }
                    is CookProPurchaseResult.Failed -> {
                        _state.value = _state.value.copy(errorMessage = result.message)
                    }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            _state.value = _state.value.copy(errorMessage = "未能完成购买，请稍后重试。")
        } finally {
            _state.value = _state.value.copy(busy = false)
        }
    }

    suspend fun restorePurchases() {
        if (!storeEnabled || _state.value.busy) return
        _state.value = _state.value.copy(busy = true, statusMessage = null, errorMessage = null)
        try {
            billingMutex.withLock {
                val ownership = billing.queryOwnedLifetime()
                applyOwnershipQuery(ownership)
                when (ownership) {
                    is CookProOwnershipQuery.Owned -> {
                        _state.value = _state.value.copy(
                            statusMessage = if (ownership.acknowledged) {
                                "已恢复 Cook Pro 永久买断权益。"
                            } else {
                                "已找到购买记录，商店确认中，将在回到前台时自动重试。"
                            },
                        )
                    }
                    CookProOwnershipQuery.NotOwned -> {
                        _state.value = _state.value.copy(
                            statusMessage = "未在当前商店账号查到 Cook Pro 购买记录。",
                        )
                    }
                    CookProOwnershipQuery.Unavailable -> {
                        _state.value = _state.value.copy(
                            errorMessage = "暂时无法连接商店核对购买记录，已保留本机状态。",
                        )
                    }
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            _state.value = _state.value.copy(errorMessage = "恢复购买失败，请检查网络或商店账号。")
        } finally {
            _state.value = _state.value.copy(busy = false)
        }
    }
}

internal class GooglePlayCookProBillingClient(
    private val context: Context,
) : CookProBillingClient {
    private sealed interface RawPurchaseOutcome {
        data object VerifyOwnership : RawPurchaseOutcome
        data object Cancelled : RawPurchaseOutcome
        data object Pending : RawPurchaseOutcome
        data class Failed(val message: String) : RawPurchaseOutcome
    }

    @Volatile
    private var pendingPurchase: CompletableDeferred<RawPurchaseOutcome>? = null

    private fun newClient(onPurchaseResult: ((BillingResult, List<Purchase>?) -> Unit)? = null): BillingClient =
        BillingClient.newBuilder(context.applicationContext)
            .enablePendingPurchases(
                PendingPurchasesParams.newBuilder().enableOneTimeProducts().build(),
            )
            .setListener { result, purchases ->
                onPurchaseResult?.invoke(result, purchases)
                pendingPurchase?.let { deferred ->
                    when (result.responseCode) {
                        BillingClient.BillingResponseCode.OK -> {
                            val match = purchases?.firstOrNull { CookProProductId.PRO_LIFETIME in it.products }
                            when (match?.purchaseState) {
                                Purchase.PurchaseState.PURCHASED -> deferred.complete(RawPurchaseOutcome.VerifyOwnership)
                                Purchase.PurchaseState.PENDING -> deferred.complete(RawPurchaseOutcome.Pending)
                                else -> deferred.complete(RawPurchaseOutcome.Failed("未收到有效购买凭证，请稍后恢复购买。"))
                            }
                        }
                        BillingClient.BillingResponseCode.USER_CANCELED -> deferred.complete(RawPurchaseOutcome.Cancelled)
                        BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED -> deferred.complete(RawPurchaseOutcome.VerifyOwnership)
                        else -> deferred.complete(RawPurchaseOutcome.Failed("商店未能完成交易（代码 ${result.responseCode}）。"))
                    }
                }
            }
            .build()

    private suspend fun connect(client: BillingClient): Boolean = suspendCancellableCoroutine { cont ->
        client.startConnection(object : BillingClientStateListener {
            override fun onBillingSetupFinished(result: BillingResult) {
                if (cont.isActive) cont.resume(result.responseCode == BillingClient.BillingResponseCode.OK)
            }

            override fun onBillingServiceDisconnected() {
                if (cont.isActive) cont.resume(false)
            }
        })
    }

    override suspend fun queryOffer(): CookProProductOffer? {
        val client = newClient()
        try {
            if (!connect(client)) return null
            val details = queryDetails(client) ?: return null
            val oneTime = details.oneTimePurchaseOfferDetails ?: return null
            return CookProProductOffer(
                productId = details.productId,
                title = details.name,
                formattedPrice = oneTime.formattedPrice,
            )
        } finally {
            runCatching { client.endConnection() }
        }
    }

    private suspend fun queryDetails(client: BillingClient): ProductDetails? = suspendCancellableCoroutine { cont ->
        val params = QueryProductDetailsParams.newBuilder()
            .setProductList(
                listOf(
                    QueryProductDetailsParams.Product.newBuilder()
                        .setProductId(CookProProductId.PRO_LIFETIME)
                        .setProductType(BillingClient.ProductType.INAPP)
                        .build(),
                ),
            )
            .build()
        client.queryProductDetailsAsync(params) { result, productDetailsResult ->
            if (!cont.isActive) return@queryProductDetailsAsync
            if (result.responseCode == BillingClient.BillingResponseCode.OK) {
                cont.resume(productDetailsResult.productDetailsList.firstOrNull { it.productId == CookProProductId.PRO_LIFETIME })
            } else {
                cont.resume(null)
            }
        }
    }

    override suspend fun queryOwnedLifetime(): CookProOwnershipQuery {
        val client = newClient()
        try {
            if (!connect(client)) return CookProOwnershipQuery.Unavailable
            return queryOwnedLifetime(client)
        } finally {
            runCatching { client.endConnection() }
        }
    }

    private suspend fun queryOwnedLifetime(client: BillingClient): CookProOwnershipQuery {
        val purchases = suspendCancellableCoroutine<List<Purchase>?> { cont ->
            val params = QueryPurchasesParams.newBuilder()
                .setProductType(BillingClient.ProductType.INAPP)
                .build()
            client.queryPurchasesAsync(params) { result, list ->
                if (!cont.isActive) return@queryPurchasesAsync
                cont.resume(if (result.responseCode == BillingClient.BillingResponseCode.OK) list else null)
            }
        } ?: return CookProOwnershipQuery.Unavailable
        val owned = purchases.firstOrNull {
            CookProProductId.PRO_LIFETIME in it.products && it.purchaseState == Purchase.PurchaseState.PURCHASED
        } ?: return CookProOwnershipQuery.NotOwned
        if (owned.isAcknowledged) return CookProOwnershipQuery.Owned(acknowledged = true)
        val ackParams = AcknowledgePurchaseParams.newBuilder()
            .setPurchaseToken(owned.purchaseToken)
            .build()
        val ackOk = suspendCancellableCoroutine { cont ->
            client.acknowledgePurchase(ackParams) { ackResult ->
                if (cont.isActive) cont.resume(ackResult.responseCode == BillingClient.BillingResponseCode.OK)
            }
        }
        return CookProOwnershipQuery.Owned(acknowledged = ackOk)
    }

    override suspend fun purchaseLifetime(
        activity: ComponentActivity,
        expectedFormattedPrice: String?,
    ): CookProPurchaseResult {
        val client = newClient()
        try {
            if (!connect(client)) return CookProPurchaseResult.Failed("当前设备无法连接 Google Play 商店。")
            val details = queryDetails(client)
                ?: return CookProPurchaseResult.Failed("暂未获取到 Cook Pro 商品信息，请稍后重试。")
            val oneTime = details.oneTimePurchaseOfferDetails
                ?: return CookProPurchaseResult.Failed("暂未获取到 Cook Pro 商品价格，请稍后重试。")
            val freshOffer = CookProProductOffer(
                productId = details.productId,
                title = details.name,
                formattedPrice = oneTime.formattedPrice,
            )
            if (expectedFormattedPrice != null && freshOffer.formattedPrice != expectedFormattedPrice) {
                return CookProPurchaseResult.PriceChanged(freshOffer)
            }
            val deferred = CompletableDeferred<RawPurchaseOutcome>()
            pendingPurchase = deferred
            val flowParams = BillingFlowParams.newBuilder()
                .setProductDetailsParamsList(
                    listOf(
                        BillingFlowParams.ProductDetailsParams.newBuilder()
                            .setProductDetails(details)
                            .build(),
                    ),
                )
                .build()
            val launchResult = client.launchBillingFlow(activity, flowParams)
            val rawOutcome = when (launchResult.responseCode) {
                BillingClient.BillingResponseCode.OK -> {
                    withTimeoutOrNull(180_000L) { deferred.await() } ?: RawPurchaseOutcome.Pending
                }
                BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED -> RawPurchaseOutcome.VerifyOwnership
                BillingClient.BillingResponseCode.USER_CANCELED -> RawPurchaseOutcome.Cancelled
                else -> RawPurchaseOutcome.Failed("未能打开付款页（代码 ${launchResult.responseCode}）。")
            }
            return when (rawOutcome) {
                RawPurchaseOutcome.VerifyOwnership -> {
                    when (val verified = queryOwnedLifetime(client)) {
                        is CookProOwnershipQuery.Owned -> {
                            CookProPurchaseResult.Purchased(acknowledged = verified.acknowledged)
                        }
                        CookProOwnershipQuery.NotOwned -> {
                            CookProPurchaseResult.Failed("未能核验到有效的购买记录，请稍后点「恢复购买」。")
                        }
                        CookProOwnershipQuery.Unavailable -> {
                            CookProPurchaseResult.Failed("暂时无法连接商店核对购买记录，请稍后重试。")
                        }
                    }
                }
                RawPurchaseOutcome.Cancelled -> CookProPurchaseResult.Cancelled
                RawPurchaseOutcome.Pending -> CookProPurchaseResult.Pending
                is RawPurchaseOutcome.Failed -> CookProPurchaseResult.Failed(rawOutcome.message)
            }
        } finally {
            pendingPurchase = null
            runCatching { client.endConnection() }
        }
    }
}

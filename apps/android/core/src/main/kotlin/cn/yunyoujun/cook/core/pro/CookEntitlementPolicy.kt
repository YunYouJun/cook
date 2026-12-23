package cn.yunyoujun.cook.core.pro

/**
 * 与 iOS `CookCore/CookEntitlementPolicy.swift` 1:1 对齐的 Cook Pro 商品标识与免费额度策略。
 * 免费上限仅阻止新增超出部分，既有数据永不删除、不锁定、仍可编辑/导出/消耗。
 */
object CookProProductId {
    const val PRO_LIFETIME = "fun.yunle.cook.pro_lifetime"
}

object CookEntitlementPolicy {
    const val FREE_FRIDGE_IN_STOCK_LIMIT = 12
    const val FREE_PRIVATE_RECIPE_LIMIT = 3
    const val FREE_SPECIAL_SHOWCASE_LIMIT = 1

    fun canAddFridgeItem(currentInStockCount: Int, hasProAccess: Boolean): Boolean =
        hasProAccess || currentInStockCount < FREE_FRIDGE_IN_STOCK_LIMIT

    fun canAddFridgeItems(currentInStockCount: Int, addingCount: Int, hasProAccess: Boolean): Boolean =
        hasProAccess || addingCount <= 0 || currentInStockCount + addingCount <= FREE_FRIDGE_IN_STOCK_LIMIT

    fun canAddPrivateRecipe(currentCount: Int, hasProAccess: Boolean): Boolean =
        hasProAccess || currentCount < FREE_PRIVATE_RECIPE_LIMIT

    fun canOpenSpecialShowcase(index: Int, hasProAccess: Boolean): Boolean =
        hasProAccess || index < FREE_SPECIAL_SHOWCASE_LIMIT
}

data class CookProSnapshot(
    val hasProLifetime: Boolean = false,
    val hasActiveMembership: Boolean = false,
) {
    val hasProAccess: Boolean
        get() = hasProLifetime || hasActiveMembership
}

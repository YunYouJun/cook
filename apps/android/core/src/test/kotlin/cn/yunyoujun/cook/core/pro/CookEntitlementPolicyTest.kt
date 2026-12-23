package cn.yunyoujun.cook.core.pro

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CookEntitlementPolicyTest {
    @Test
    fun enforcesFreeLimitsAndUnlocksWithProOrMembership() {
        assertTrue(CookEntitlementPolicy.canAddFridgeItem(11, hasProAccess = false))
        assertFalse(CookEntitlementPolicy.canAddFridgeItem(12, hasProAccess = false))
        assertTrue(CookEntitlementPolicy.canAddFridgeItem(12, hasProAccess = true))

        assertTrue(CookEntitlementPolicy.canAddFridgeItems(10, 2, hasProAccess = false))
        assertFalse(CookEntitlementPolicy.canAddFridgeItems(10, 3, hasProAccess = false))
        assertTrue(CookEntitlementPolicy.canAddFridgeItems(10, 3, hasProAccess = true))

        assertTrue(CookEntitlementPolicy.canAddPrivateRecipe(2, hasProAccess = false))
        assertFalse(CookEntitlementPolicy.canAddPrivateRecipe(3, hasProAccess = false))
        assertTrue(CookEntitlementPolicy.canAddPrivateRecipe(3, hasProAccess = true))

        assertTrue(CookEntitlementPolicy.canOpenSpecialShowcase(0, hasProAccess = false))
        assertFalse(CookEntitlementPolicy.canOpenSpecialShowcase(1, hasProAccess = false))
        assertTrue(CookEntitlementPolicy.canOpenSpecialShowcase(1, hasProAccess = true))

        assertFalse(CookProSnapshot().hasProAccess)
        assertTrue(CookProSnapshot(hasProLifetime = true).hasProAccess)
        assertTrue(CookProSnapshot(hasActiveMembership = true).hasProAccess)
    }
}

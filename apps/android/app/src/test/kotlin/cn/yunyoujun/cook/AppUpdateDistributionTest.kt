package cn.yunyoujun.cook

import android.content.Context
import android.content.pm.PackageManager
import androidx.test.core.app.ApplicationProvider
import cn.yunyoujun.cook.platform.AppUpdateHost
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class AppUpdateDistributionTest {
    @Test
    fun updaterPermissionAndSdkMatchDistributionChannel() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        @Suppress("DEPRECATION")
        val requestedPermissions = context.packageManager
            .getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
            .requestedPermissions
            ?.toSet()
            .orEmpty()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        try {
            val controller = AppUpdateHost.create(context, scope)
            if (BuildConfig.COOK_SELF_UPDATE_ENABLED) {
                assertNotNull(controller)
                assertEquals(
                    "https://dl.yunle.fun/cook/android-latest.json",
                    BuildConfig.COOK_ANDROID_UPDATE_MANIFEST_URL,
                )
                assertTrue(requestedPermissions.contains("android.permission.REQUEST_INSTALL_PACKAGES"))
                Class.forName("fun.yunle.updater.DirectAppUpdateManager")
            } else {
                assertNull(controller)
                assertFalse(requestedPermissions.contains("android.permission.REQUEST_INSTALL_PACKAGES"))
                try {
                    Class.forName("fun.yunle.updater.DirectAppUpdateManager")
                    fail("Play distribution must not bundle fun.yunle.updater.DirectAppUpdateManager")
                } catch (_: ClassNotFoundException) {
                    // Expected on play/store distribution.
                }
            }
        } finally {
            scope.cancel()
        }
    }
}

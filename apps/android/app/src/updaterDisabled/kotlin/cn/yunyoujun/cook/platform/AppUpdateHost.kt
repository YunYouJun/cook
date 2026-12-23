package cn.yunyoujun.cook.platform

import android.content.Context
import androidx.compose.runtime.Composable
import kotlinx.coroutines.CoroutineScope

class AppUpdateController {
    fun scheduleAutomaticCheckIfDue() {}
    fun onHostResumed(@Suppress("UNUSED_PARAMETER") context: Context) {}
}

object AppUpdateHost {
    fun create(
        @Suppress("UNUSED_PARAMETER") context: Context,
        @Suppress("UNUSED_PARAMETER") scope: CoroutineScope,
    ): AppUpdateController? = null
}

@Composable
internal fun AppUpdateAboutSection(@Suppress("UNUSED_PARAMETER") controller: AppUpdateController?) {}

@Composable
internal fun AppUpdateDialogHost(@Suppress("UNUSED_PARAMETER") controller: AppUpdateController?) {}

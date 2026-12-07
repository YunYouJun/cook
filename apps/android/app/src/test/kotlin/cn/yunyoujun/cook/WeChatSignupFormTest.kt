package cn.yunyoujun.cook

import androidx.activity.ComponentActivity
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextReplacement
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.navigation3.rememberViewModelStoreNavEntryDecorator
import androidx.navigation3.runtime.entryProvider
import androidx.navigation3.runtime.rememberNavBackStack
import androidx.navigation3.runtime.rememberSaveableStateHolderNavEntryDecorator
import androidx.navigation3.ui.NavDisplay
import cn.yunyoujun.cook.data.remote.HttpResponsePayload
import cn.yunyoujun.cook.data.remote.HttpTransport
import cn.yunyoujun.cook.data.remote.WeChatAccountException
import cn.yunyoujun.cook.data.remote.YunlefunAccountService
import cn.yunyoujun.cook.ui.navigation.CookNavKey
import cn.yunyoujun.cook.ui.screens.WeChatSignupForm
import cn.yunyoujun.cook.ui.state.WeChatSignupViewModel
import cn.yunyoujun.cook.ui.theme.CookTheme
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.atomic.AtomicInteger

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class WeChatSignupFormTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun malformedPhoneDoesNotTriggerAnyNetworkRequestAndLegacySignupFailsClosed() {
        val requests = AtomicInteger(0)
        val service = YunlefunAccountService(object : HttpTransport {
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
                return HttpResponsePayload(500, "{}")
            }
        })

        compose.setContent {
            CookTheme {
                val backStack = rememberNavBackStack(CookNavKey.SettingsTab)
                NavDisplay(
                    backStack = backStack,
                    entryDecorators = listOf(
                        rememberSaveableStateHolderNavEntryDecorator(),
                        rememberViewModelStoreNavEntryDecorator(),
                    ),
                    onBack = { backStack.removeLastOrNull() },
                    entryProvider = entryProvider {
                        entry<CookNavKey.SettingsTab> {
                            Button(onClick = { backStack.add(CookNavKey.WeChatSignup) }) { Text("使用微信注册") }
                        }
                        entry<CookNavKey.WeChatSignup> {
                            val model = viewModel {
                                WeChatSignupViewModel(service, authorize = { null }) { _, _, _ -> false }
                            }
                            WeChatSignupForm(model, onBack = { backStack.removeLastOrNull() })
                        }
                    },
                )
            }
        }

        compose.onNodeWithText("使用微信注册").performClick()
        val phoneField = compose.onNodeWithText("中国大陆手机号")
        for (invalid in listOf("+86 139 0000 00001", "13900000000 ext 1")) {
            phoneField.performTextReplacement(invalid)
            compose.onNodeWithText("发送短信验证码").assertIsNotEnabled()
            phoneField.performImeAction()
        }
        assertEquals(0, requests.get())

        val error = runBlocking {
            runCatching { service.sendWeChatSignupSms("13900000000", null, "device") }.exceptionOrNull()
        }
        assertEquals(WeChatAccountException.Reason.UNAVAILABLE, (error as? WeChatAccountException)?.reason)
        assertTrue(requests.get() == 0)
    }
}

package cn.yunyoujun.cook

import androidx.activity.ComponentActivity
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import cn.yunyoujun.cook.data.remote.MembershipSession
import cn.yunyoujun.cook.ui.screens.AccountDeletionEntry
import cn.yunyoujun.cook.ui.screens.HelpAndFeedbackScreen
import cn.yunyoujun.cook.ui.theme.CookTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SettingsParityTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun helpSeparatesNativeReportsFromSuggestionsAndMarksExternalDestinations() {
        var opened = 0
        compose.setContent {
            CookTheme {
                HelpAndFeedbackScreen(
                    weChatSupport = "https://example.com",
                    showAppIssue = true,
                    onOpenAppIssue = { opened++ },
                    onOpenFeedback = {},
                    onOpenContribution = {},
                    onBack = {},
                )
            }
        }
        compose.onNodeWithText("提交功能建议、点菜或补充联系方式").assertExists()
        fun clickLabel(title: String) =
            compose.onNodeWithText(title).fetchSemanticsNode().config[SemanticsActions.OnClick].label
        for (title in listOf("应用故障", "意见反馈", "菜谱投稿")) assertNull(clickLabel(title))
        for (title in listOf("微信客服", "支持中心", "需求墙")) assertEquals("在外部应用中打开", clickLabel(title))
        compose.onNodeWithText("应用故障").performClick()
        assertEquals(1, opened)
    }

    @Test
    fun deletionOffersSeparateActionsAndDismissesOnSessionOrAvailabilityChange() {
        val session = mutableStateOf(MembershipSession("user", 1))
        val enabled = mutableStateOf(true)
        val actions = mutableListOf<String>()
        compose.setContent {
            CookTheme {
                AccountDeletionEntry(
                    session.value, "云朵", enabled.value,
                    onOpenWebsite = { actions.add("website") },
                    onSignOut = { actions.add("signOut") },
                )
            }
        }
        val entry = compose.onNodeWithText("申请注销账号")
        val website = compose.onNodeWithText("前往云乐坊网站")
        entry.performClick()
        compose.onNodeWithText("当前账号：云朵").assertExists()
        compose.onNodeWithText("私人菜谱会保留", substring = true).assertExists()
        compose.onNodeWithText("取消").performClick()
        website.assertDoesNotExist()

        entry.performClick()
        compose.runOnIdle { session.value = MembershipSession("user", 2) }
        website.assertDoesNotExist()
        entry.performClick()
        compose.runOnIdle { enabled.value = false }
        website.assertDoesNotExist()
        entry.assertIsNotEnabled()
        assertEquals(emptyList<String>(), actions)

        compose.runOnIdle { enabled.value = true }
        entry.performClick()
        compose.onNodeWithText("仅退出登录").performClick()
        website.assertDoesNotExist()
        assertEquals(listOf("signOut"), actions)
        entry.performClick()
        website.performClick()
        website.assertDoesNotExist()
        assertEquals(listOf("signOut", "website"), actions)
    }
}

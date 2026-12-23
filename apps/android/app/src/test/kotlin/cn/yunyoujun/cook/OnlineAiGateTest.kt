package cn.yunyoujun.cook

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.yunyoujun.cook.core.ai.StepGuidanceKind
import cn.yunyoujun.cook.core.ai.StepGuidancePrompt
import cn.yunyoujun.cook.core.recipe.RecipePresentation
import cn.yunyoujun.cook.data.local.AiProviderMode
import cn.yunyoujun.cook.data.repository.CatalogLoadState
import cn.yunyoujun.cook.ui.screens.KitchenStepGuidanceDialog
import cn.yunyoujun.cook.ui.screens.OnlineAiUnavailableScreen
import cn.yunyoujun.cook.ui.state.KitchenStepGuidanceModel
import cn.yunyoujun.cook.ui.theme.CookTheme
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class OnlineAiGateTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun appContainerAlignsOnlineAiServicesWithBuildFlag() {
        val container = (compose.activity.application as CookApplication).container
        assertEquals(BuildConfig.COOK_ONLINE_AI_ENABLED, container.onlineAiEnabled)
        if (!BuildConfig.COOK_ONLINE_AI_ENABLED) {
            assertNull(container.fridgeVisionService)
            assertEquals(false, container.managedAiService.isConfigured)
            assertEquals(false, container.managedStepGuidanceService.isConfigured)
        }
    }

    @Test
    fun disabledOnlineAiShowsUnavailablePage() {
        compose.setContent {
            CookTheme {
                OnlineAiUnavailableScreen(onBack = {})
            }
        }
        compose.onNodeWithText("当前版本未启用联网 AI").assertIsDisplayed()
    }

    @Test
    fun disabledOnlineAiHidesAiSettingsInStepDialog() {
        val container = (compose.activity.application as CookApplication).container
        runBlocking { container.catalogRepository.loadIfNeeded() }
        val snapshot = (container.catalogRepository.state.value as CatalogLoadState.Ready).snapshot
        val recipe = requireNotNull(snapshot.recipe(250))
        val text = requireNotNull(snapshot.recipeText(recipe.id))
        val step = RecipePresentation(text).steps.first()

        compose.setContent {
            CookTheme {
                val model: KitchenStepGuidanceModel = viewModel()
                KitchenStepGuidanceDialog(
                    model = model,
                    stepNumber = step.number,
                    stepText = step.text,
                    provider = AiProviderMode.DISABLED,
                    signedIn = false,
                    onlineAiEnabled = false,
                    makePrompt = { kind: StepGuidanceKind, q: String? ->
                        StepGuidancePrompt(recipe, text, snapshot.data.meta.dataVersion, step, 1, kind, q, "0")
                    },
                    perform = { error("Must not call remote guidance when disabled") },
                    onOpenAiSettings = {},
                    onOpenAccount = {},
                    onOpenMembership = {},
                )
            }
        }
        compose.onNodeWithText("当前版本未启用联网 AI，可继续对照本步原文操作。").assertIsDisplayed()
        compose.onNodeWithText("AI 设置").assertDoesNotExist()
    }
}

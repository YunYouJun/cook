<script lang="ts" setup>
import type { RecipeMatch } from '@yunyoujun/cook'
import type { CookFunnelResultsState } from '~/composables/useCookFunnel'
import type { CookingStyle } from '~/composables/useCookingStyle'
import type { RecipeItem } from '~/types'
import { onIonViewDidEnter, onIonViewWillLeave } from '@ionic/vue'
import { useCookFunnel } from '~/composables/useCookFunnel'
import { useCookingStyle } from '~/composables/useCookingStyle'
import { cookDocumentHead, publicPages } from '~/constants'
import { yunleHaptic } from '~/utils/yunleHost'

definePageMeta({
  alias: ['/', '/home', '/tabs'],
})

useHead(cookDocumentHead(publicPages.home))

const rStore = useRecipeStore()
const nuxtApp = useNuxtApp()
const { style: cookingStyle, pantry: workbenchPantry, canPersist } = useCookingStyle()
const desktop = useMediaQuery('(min-width: 1024px)')
const active = shallowRef(false)
const documentVisibility = useDocumentVisibility()
const classicResultsState = shallowRef<CookFunnelResultsState>('hidden')
const workbenchResultsState = shallowRef<CookFunnelResultsState>('hidden')
const workbenchMatchCount = shallowRef(0)
const activeMatchCount = computed(() => cookingStyle.value === 'classic' ? rStore.recipeMatches.length : workbenchMatchCount.value)
useCookFunnel(computed(() => ({
  active: active.value && documentVisibility.value === 'visible',
  hasIngredients: rStore.selectedStuff.length > 0,
  results: cookingStyle.value === 'classic' ? classicResultsState.value : workbenchResultsState.value,
})))
onIonViewDidEnter(() => {
  active.value = true
  void nuxtApp.callHook('cook:home-ready')
})
onIonViewWillLeave(() => {
  active.value = false
})
const panelRef = ref<{ $el: HTMLElement }>()
const flightTarget = computed(() => panelRef.value?.$el)
const contentRef = ref<{ $el: HTMLIonContentElement }>()
const styleSwitchRef = useTemplateRef<{ focus: () => void }>('styleSwitch')
const reducedMotion = usePreferredReducedMotion()

async function changeCookingStyle(style: CookingStyle) {
  cookingStyle.value = style
  await nextTick()
  void contentRef.value?.$el.scrollToTop(0)
  styleSwitchRef.value?.focus()
}

/** 结果弹层遮住的高度，留作页面底部空白 */
const panelInset = ref(0)

const hasSelection = computed(() => rStore.selectedStuff.length > 0 || Boolean(rStore.curTool) || rStore.hasReviewedSelection)

function reset() {
  rStore.reset()
  void yunleHaptic('medium')
}

function scrollTop() {
  void contentRef.value?.$el.scrollToTop(reducedMotion.value === 'reduce' ? 0 : 300)
}

const feedback = useRecipeFeedback()
const selection = () => ({ stuff: rStore.selectedStuff, tool: rStore.curTool || undefined, mode: rStore.curMode })

const detail = shallowRef<{ recipe: RecipeItem, match?: RecipeMatch }>()
const detailOpen = ref(false)
function openDetail(recipe: RecipeItem, match?: RecipeMatch, explicitRank?: number) {
  detail.value = { recipe, match }
  detailOpen.value = true

  // 匿名记录「这组食材下点开了第几个结果」，用来评估和调整排序
  const rank = typeof explicitRank === 'number'
    ? explicitRank
    : match ? rStore.recipeMatches.indexOf(match) : -1
  if (!rStore.hasReviewedSelection && rank >= 0 && typeof recipe.id === 'number')
    feedback.signal({ type: 'open', ...selection(), recipeId: recipe.id, rank })
}

// 停在一组没有结果的食材上时记一次，用来发现缺哪些菜
watchDebounced(
  () => [cookingStyle.value, rStore.isSearching, rStore.recipesLength, rStore.selectedStuff.join('、'), rStore.curTool, rStore.curMode, rStore.keyword, activeMatchCount.value, rStore.hasReviewedSelection],
  () => {
    if (!rStore.hasReviewedSelection && !rStore.isSearching && rStore.recipesLength && rStore.selectedStuff.length && !rStore.keyword && !activeMatchCount.value)
      feedback.signal({ type: 'empty', ...selection() })
  },
  { debounce: 3000 },
)
</script>

<template>
  <ion-page class="cooking-page">
    <ion-header :key="cookingStyle" :translucent="true">
      <ion-toolbar>
        <ion-buttons :slot="desktop ? 'end' : 'start'">
          <CookingStyleSwitch ref="styleSwitch" :desktop="desktop" :model-value="cookingStyle" @update:model-value="changeCookingStyle" />
        </ion-buttons>
        <ion-buttons slot="end">
          <ReviewedRecipeFilters
            :goal-options="rStore.reviewedGoalOptions"
            :scene-options="rStore.reviewedSceneOptions"
            :selected-goal="rStore.dietaryGoal"
            :selected-scene="rStore.discoveryScene"
            :loading="rStore.isReviewingRecipes"
            :loaded="rStore.hasLoadedReviewedRecipes"
            :unavailable-message="rStore.reviewedCatalogError"
            @select-goal="rStore.toggleDietaryGoal"
            @select-scene="rStore.toggleDiscoveryScene"
            @load="rStore.loadReviewedRecipes()"
          />
          <ion-button class="cooking-clear" :disabled="!hasSelection" @click="reset">
            清空
          </ion-button>
        </ion-buttons>
      </ion-toolbar>
    </ion-header>

    <ion-content ref="contentRef" :class="{ 'workbench-content': cookingStyle === 'workbench', 'desktop-classic-content': desktop && cookingStyle === 'classic' }" :style="{ '--padding-bottom': `${cookingStyle === 'classic' && !desktop ? panelInset + 16 : 16}px` }">
      <IosDownloadCard dismissible />

      <p v-if="!canPersist" class="style-storage-note" role="status">
        浏览器暂时无法保存样式偏好，本次仍可切换使用。
      </p>
      <LazyCookingWorkbench v-if="cookingStyle === 'workbench'" v-model:pantry="workbenchPantry" :desktop="desktop" @detail="openDetail" @results-state="workbenchResultsState = $event" @workbench-match-count="workbenchMatchCount = $event" />
      <ChooseFood v-else :desktop="desktop" :flight-target="flightTarget" />
    </ion-content>

    <ResultsPanel v-if="cookingStyle === 'classic'" ref="panelRef" v-model:inset="panelInset" :desktop="desktop" :active="active" @scroll-top="scrollTop" @detail="openDetail" @results-state="classicResultsState = $event" />
    <LazyRecipeDetailSheet v-if="detail" v-model:open="detailOpen" :recipe="detail.recipe" :match="detail.match" />
  </ion-page>
</template>

<style scoped>
.cooking-page {
  --cook-results-width: clamp(340px, 44%, 640px);
}
.desktop-classic-content {
  --padding-start: 8px;
  --padding-end: calc(var(--cook-results-width) + 32px);
  --padding-top: 8px;
}
.style-storage-note {
  margin: 12px 20px;
  font-size: 14px;
  text-align: center;
}
@media (min-width: 1024px) {
  .cooking-clear {
    margin-inline-start: 14px;
    font-size: 13px;
  }
}
</style>

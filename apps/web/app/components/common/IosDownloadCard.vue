<script setup lang="ts">
import { useStorage } from '@vueuse/core'
import { iosAppName, links, namespace } from '~/constants'

const { dismissible = false } = defineProps<{
  dismissible?: boolean
}>()

const dismissed = useStorage(`${namespace}:ios-beta-banner-dismissed`, false, undefined, {
  writeDefaults: false,
  // Optional promotion: keep dismissal usable in memory if storage is unavailable.
  onError: () => undefined,
})
</script>

<template>
  <aside v-if="dismissible && !dismissed" class="ios-download-prompt" :aria-label="`${iosAppName} iOS 版下载`">
    <a class="ios-download-prompt-link" :href="links.appStore" target="_blank" rel="noopener noreferrer">
      <img src="/brand/cook-app-icon.svg" alt="" width="28" height="28">
      <span>{{ iosAppName }} iOS 版下载</span>
      <ion-icon :icon="ioniconsChevronForward" aria-hidden="true" />
    </a>
    <button class="ios-download-prompt-close" type="button" aria-label="关闭 iOS 下载提示" @click="dismissed = true">
      <ion-icon :icon="ioniconsCloseOutline" aria-hidden="true" />
    </button>
  </aside>
  <aside v-else-if="!dismissible" class="ios-download-card" :aria-label="`${iosAppName} iOS 版下载`">
    <img class="ios-download-icon" src="/brand/cook-app-icon.svg" alt="" width="44" height="44">
    <div class="ios-download-copy">
      <h2>{{ iosAppName }} iOS 版下载</h2>
      <p>iPhone / iPad · iOS 17+</p>
    </div>
    <div class="ios-download-actions">
      <a class="ios-download-join" :href="links.appStore" target="_blank" rel="noopener noreferrer">在 App Store 下载</a>
      <a class="ios-download-guide" :href="links.feedbackGuide" target="_blank" rel="noopener noreferrer">进群反馈</a>
    </div>
  </aside>
</template>

<style scoped>
.ios-download-prompt {
  display: flex;
  align-items: center;
  margin: 0 16px 4px;
  border-bottom: 0.5px solid var(--ion-color-step-200, #d1d1d6);
}
.ios-download-prompt-link {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 10px;
  min-width: 0;
  min-height: 52px;
  border: 0;
  color: var(--ion-text-color-step-400, #636366);
  font-size: 13px;
  text-decoration: none;
}
.ios-download-prompt-link img {
  flex: none;
  border-radius: 6px;
}
.ios-download-prompt-link ion-icon {
  width: 14px;
  height: 14px;
  color: var(--ion-color-step-400, #aeaeb2);
}
.ios-download-prompt-close {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 8px;
  color: var(--ion-text-color-step-400, #636366);
  font-size: 18px;
  cursor: pointer;
}
.ios-download-prompt :focus-visible {
  outline: 2px solid var(--ion-color-primary);
  outline-offset: -2px;
  border-radius: 8px;
}
.ios-download-card {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px 12px;
  margin: 12px 16px 16px;
  padding: 16px;
  border: 1px solid var(--ion-color-primary);
  border-color: color-mix(in srgb, var(--ion-color-primary) 22%, transparent);
  border-radius: 16px;
  background: var(--ion-item-background, #fff);
  color: var(--ion-text-color, #1c1c1e);
}
.ios-download-icon {
  border-radius: 10px;
}
.ios-download-copy h2 {
  margin: 0 0 4px;
  font-size: 16px;
  font-weight: 600;
  line-height: 22px;
}
.ios-download-copy p {
  margin: 0;
  color: var(--ion-text-color-step-400, #636366);
  font-size: 12px;
  line-height: 18px;
}
.ios-download-actions {
  grid-column: 2 / -1;
  display: flex;
  flex-wrap: wrap;
  gap: 0 16px;
  align-items: center;
}
.ios-download-actions a {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  border: 0;
  color: var(--ion-color-primary);
  font-size: 14px;
  text-decoration: none;
}
.ios-download-actions .ios-download-join {
  padding: 0 14px;
  border-radius: 10px;
  background: var(--ion-color-primary);
  color: var(--ion-color-primary-contrast, #fff);
  font-weight: 600;
}
.ios-download-guide:hover {
  text-decoration: underline;
}
.ios-download-prompt-close:hover {
  background: var(--cook-fill, #8882);
}
.ios-download-card :focus-visible {
  outline: 2px solid var(--ion-color-primary);
  outline-offset: 3px;
}
@media (max-width: 479px) {
  .ios-download-actions {
    grid-column: 1 / -1;
  }
}
</style>

<script lang="ts" setup>
import NativeReturnCopy from '~/components/auth/NativeReturnCopy.vue'
import { nativeReturnUrl } from '~/utils/authInitialization'

const returnLink = shallowRef('')
const router = useRouter()

function updateReturnLink() {
  if (!import.meta.client)
    return
  const href = `${window.location.origin}${window.location.pathname}${window.location.search}${window.location.hash}`
  returnLink.value = nativeReturnUrl(href) ?? ''
}

watch(() => router.currentRoute.value.fullPath, () => {
  updateReturnLink()
}, { immediate: true })

onMounted(() => {
  updateReturnLink()
})

const message = computed(() =>
  returnLink.value
    ? '请返回云食册继续。如未自动跳转，可复制回调链接并粘贴到应用。'
    : '未能返回云食册，请在应用中重新授权，或返回网页版登录',
)
</script>

<template>
  <ion-page>
    <ion-header>
      <ion-toolbar>
        <ion-title>登录授权</ion-title>
      </ion-toolbar>
    </ion-header>

    <ion-content>
      <ion-list :inset="true">
        <ion-item>
          <ion-icon
            slot="start"
            :color="returnLink ? 'success' : 'danger'"
            :icon="returnLink ? ioniconsCheckmarkCircleOutline : ioniconsAlertCircleOutline"
          />
          <ion-label class="ion-text-wrap">
            {{ message }}
          </ion-label>
        </ion-item>
        <NativeReturnCopy v-if="returnLink" :link="returnLink" />
        <ion-item href="/my" detail>
          <ion-label>返回我的</ion-label>
        </ion-item>
      </ion-list>
    </ion-content>
  </ion-page>
</template>

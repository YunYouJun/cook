import type { Ref } from 'vue'
import { createHash, webcrypto } from 'node:crypto'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, ref, shallowRef, watch } from 'vue'

vi.unmock('vue')
const { sdkApp, sdkCall, getSession, registerFunctions } = vi.hoisted(() => {
  const sdkCall = vi.fn()
  const getSession = vi.fn()
  const sdkApp = { auth: () => ({ getSession }), callFunction: undefined as typeof sdkCall | undefined }
  return {
    sdkApp,
    getSession,
    sdkCall,
    registerFunctions: vi.fn(() => { sdkApp.callFunction = sdkCall }),
  }
})
vi.mock('@cloudbase/js-sdk/app', () => ({
  default: { init: () => sdkApp },
}))
vi.mock('@cloudbase/js-sdk/auth', () => ({ registerAuth: vi.fn() }))
vi.mock('@cloudbase/js-sdk/functions', () => ({ registerFunctions }))

describe('authenticated user data sync transports', () => {
  let wrapper: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    localStorage.clear()
    sdkApp.callFunction = undefined
    registerFunctions.mockClear()
    getSession.mockReset().mockResolvedValue({ data: { session: {} } })
    sdkCall.mockReset()
    vi.stubGlobal('crypto', webcrypto)
    vi.stubGlobal('computed', computed)
    vi.stubGlobal('watch', watch)
    const states = new Map<string, Ref<unknown>>()
    vi.stubGlobal('useState', <T>(key: string, create: () => T) => {
      if (!states.has(key))
        states.set(key, ref(create()))
      return states.get(key) as Ref<T>
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function openSyncStatus() {
    const { callCloudbaseFunction, getCloudbaseAccessToken } = await import('../apps/web/app/adapters/yunlefunAuth')
    const { useUserDataSync } = await import('../apps/web/app/composables/useUserDataSync')
    vi.stubGlobal('useYunlefunAuth', () => ({
      isAuthenticated: shallowRef(true),
      account: ref({ uid: 'u1' }),
      getAccessToken: () => getCloudbaseAccessToken('test-environment'),
      callFunction: (name: string, data: Record<string, unknown>) => callCloudbaseFunction('test-environment', name, data),
    }))
    wrapper = mount(defineComponent({
      setup() {
        const sync = useUserDataSync()
        sync.install()
        return () => h('p', sync.errorMessage.value || sync.status.value)
      },
    }))
    return wrapper
  }

  it('uses the current Bearer token for capabilities, get and sync', async () => {
    const ownerDigest = createHash('sha256').update('u1').digest('hex')
    const actions: string[] = []
    const getToken = () => `test-access-token-${actions.length}`
    getSession.mockImplementation(async () => ({ data: { session: { access_token: getToken() } } }))
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, request) => {
      expect(url).toBe('https://api.yunle.fun/cook-user-data')
      expect(request).toMatchObject({
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        headers: { 'Authorization': `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
      })
      const body = JSON.parse(String(request?.body))
      expect(body).toEqual({ action: body.action, ownerDigest, ...(body.action === 'sync' ? { document: expect.objectContaining({ version: 1 }) } : {}) })
      actions.push(body.action)
      return Response.json({ ok: true, protocolVersion: 2, document: body.document ?? null })
    }))
    const page = await openSyncStatus()
    await vi.waitFor(() => expect(page.text()).toBe('synced'))
    expect(actions).toEqual(['capabilities', 'get', 'sync'])
    expect(sdkCall).not.toHaveBeenCalled()
  })

  it.each([
    [401, '', '请重新登录后同步，本机记录已保留'],
    [403, '{"ok":false,"code":"MEMBERSHIP_REQUIRED"}', '跨平台同步需要有效的云乐坊会员，本机记录已保留'],
  ] as const)('preserves HTTP %i failures without retrying through the SDK', async (status, body, message) => {
    getSession.mockResolvedValue({ data: { session: { access_token: 'test-access-token' } } })
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status }))
    vi.stubGlobal('fetch', fetcher)
    const page = await openSyncStatus()
    await vi.waitFor(() => expect(page.text()).toBe(message))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetcher).toHaveBeenCalledOnce()
    expect(sdkCall).not.toHaveBeenCalled()
  })

  it('stops without falling back to the SDK when no Bearer token is available', async () => {
    const fetcher = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetcher)
    const page = await openSyncStatus()
    await vi.waitFor(() => expect(page.text()).toBe('请重新登录后同步，本机记录已保留'))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sdkCall).not.toHaveBeenCalled()
    expect(fetcher).not.toHaveBeenCalled()
    const { favoriteEntries } = await import('../apps/web/app/composables/store/favorite')
    expect(favoriteEntries.value).toEqual([])
  })

  it('retries a transient HTTP failure and reaches the synced state', async () => {
    getSession.mockResolvedValue({ data: { session: { access_token: 'test-access-token' } } })
    let calls = 0
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (_url, request) => {
      calls++
      if (calls === 1)
        return new Response('server error', { status: 500 })
      const body = JSON.parse(String(request?.body))
      return Response.json({
        ok: true,
        protocolVersion: 2,
        document: body.document ?? { version: 1, favorites: [], favoriteRemovals: [], histories: [], historyRemovals: [], historyClearedAt: 0 },
      })
    }))
    const page = await openSyncStatus()
    await vi.waitFor(() => expect(page.text()).toBe('云端同步失败'))
    await vi.advanceTimersByTimeAsync(1000)
    await vi.waitFor(() => expect(page.text()).toBe('synced'))
    expect(calls).toBe(3)
    expect(sdkCall).not.toHaveBeenCalled()
  })
})

import type { Ref } from 'vue'
import { createHash, webcrypto } from 'node:crypto'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, ref, shallowRef, watch } from 'vue'

vi.unmock('vue')

describe('authenticated user data sync transports', () => {
  let wrapper: ReturnType<typeof mount> | undefined
  const getAccessToken = vi.fn<() => Promise<string | null>>()

  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    localStorage.clear()
    getAccessToken.mockReset().mockResolvedValue(null)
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
    const { useUserDataSync } = await import('../apps/web/app/composables/useUserDataSync')
    vi.stubGlobal('useYunlefunAuth', () => ({
      isAuthenticated: shallowRef(true),
      account: ref({ uid: 'u1' }),
      getAccessToken,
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

  it('uses the canonical REST /v1/cook/user-data* endpoints with X-Cook-Owner-Digest', async () => {
    const ownerDigest = createHash('sha256').update('u1').digest('hex')
    const calls: string[] = []
    const getToken = () => `test-access-token-${calls.length}`
    getAccessToken.mockImplementation(async () => getToken())
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, request) => {
      const expectedAuth = `Bearer ${getToken()}`
      calls.push(`${request?.method ?? 'GET'} ${String(url)}`)
      expect(request).toMatchObject({
        credentials: 'omit',
        redirect: 'error',
        headers: expect.objectContaining({
          'Authorization': expectedAuth,
          'X-Cook-Owner-Digest': ownerDigest,
        }),
      })
      if (String(url) === 'https://api.yunle.fun/v1/cook/user-data/sync') {
        expect(request?.method).toBe('POST')
        const body = JSON.parse(String(request?.body))
        expect(body).toEqual({ document: expect.objectContaining({ version: 1 }) })
        return Response.json({ ok: true, protocolVersion: 2, document: body.document })
      }
      expect(request?.method).toBe('GET')
      expect(request?.body).toBeUndefined()
      return Response.json({ ok: true, protocolVersion: 2, document: null })
    }))
    const page = await openSyncStatus()
    await vi.waitFor(() => expect(page.text()).toBe('synced'))
    expect(calls).toEqual([
      'GET https://api.yunle.fun/v1/cook/user-data/capabilities',
      'GET https://api.yunle.fun/v1/cook/user-data',
      'POST https://api.yunle.fun/v1/cook/user-data/sync',
    ])
  })

  it.each([
    [401, '', '请重新登录后同步，本机记录已保留'],
    [403, '{"ok":false,"code":"MEMBERSHIP_REQUIRED"}', '跨平台同步需要有效的云乐坊会员，本机记录已保留'],
  ] as const)('preserves HTTP %i failures without retrying', async (status, body, message) => {
    getAccessToken.mockResolvedValue('test-access-token')
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status }))
    vi.stubGlobal('fetch', fetcher)
    const page = await openSyncStatus()
    await vi.waitFor(() => expect(page.text()).toBe(message))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetcher).toHaveBeenCalledOnce()
  })

  it('stops without network calls when no Bearer token is available', async () => {
    const fetcher = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetcher)
    const page = await openSyncStatus()
    await vi.waitFor(() => expect(page.text()).toBe('请重新登录后同步，本机记录已保留'))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetcher).not.toHaveBeenCalled()
    const { favoriteEntries } = await import('../apps/web/app/composables/store/favorite')
    expect(favoriteEntries.value).toEqual([])
  })

  it('retries a transient HTTP failure and reaches the synced state', async () => {
    getAccessToken.mockResolvedValue('test-access-token')
    let calls = 0
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (_url, request) => {
      calls++
      if (calls === 1)
        return new Response('server error', { status: 500 })
      const body = request?.body ? JSON.parse(String(request.body)) as { document?: unknown } : {}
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
  })
})

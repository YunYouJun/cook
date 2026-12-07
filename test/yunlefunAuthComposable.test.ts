import type { Ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, readonly, ref } from 'vue'

const adapters = vi.hoisted(() => ({
  consumeInitial: vi.fn(),
  start: vi.fn(),
  restore: vi.fn(),
  adopt: vi.fn(),
  signOut: vi.fn(),
  getAccessToken: vi.fn(),
}))

vi.mock('../apps/web/app/adapters/yunlefunAuth', () => ({
  createCookBrowserAuthClient: () => ({
    getAccessToken: adapters.getAccessToken,
  }),
  createOidcIdentityAdapter: () => ({
    restore: adapters.restore,
    adopt: adapters.adopt,
    signOut: adapters.signOut,
  }),
  createWebYunlefunAuthorizationAdapter: () => ({
    consumeInitial: adapters.consumeInitial,
    start: adapters.start,
  }),
}))

vi.mock('../apps/web/app/utils/yunlefunSsoConfig', () => ({
  resolveYunlefunSsoConfig: () => ({
    ok: true,
    config: {
      clientId: 'cook-web',
      issuer: 'https://auth.yunle.fun/api/auth',
      redirectUri: 'https://cook.yunyoujun.cn/auth/callback',
      resource: 'https://api.yunle.fun',
      scope: ['openid', 'profile', 'email', 'offline_access'],
    },
  }),
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('yunlefun auth initialization at the composable boundary', () => {
  const navigate = vi.fn(async () => {})

  beforeEach(() => {
    vi.resetModules()
    adapters.consumeInitial.mockReset().mockResolvedValue(null)
    adapters.start.mockReset().mockResolvedValue(null)
    adapters.restore.mockReset().mockResolvedValue(null)
    adapters.adopt.mockReset().mockResolvedValue({ uid: 'test-user', displayName: 'Test' })
    adapters.signOut.mockReset().mockResolvedValue(undefined)
    adapters.getAccessToken.mockReset().mockResolvedValue('access-token-1')
    navigate.mockClear()
    window.history.replaceState({}, '', '/home')

    const state = new Map<string, Ref<unknown>>()
    vi.stubGlobal('useState', <T>(key: string, create: () => T) => {
      if (!state.has(key))
        state.set(key, ref(create()))
      return state.get(key) as Ref<T>
    })
    vi.stubGlobal('useRuntimeConfig', () => ({ public: {} }))
    vi.stubGlobal('computed', computed)
    vi.stubGlobal('readonly', readonly)
    vi.stubGlobal('navigateTo', navigate)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    window.history.replaceState({}, '', '/')
  })

  it('initializes before a user signs in ahead of deferred startup', async () => {
    const { useYunlefunAuth } = await import('../apps/web/app/composables/useYunlefunAuth')
    const auth = useYunlefunAuth()

    await auth.signIn()

    expect(adapters.restore).toHaveBeenCalledOnce()
    expect(adapters.start).toHaveBeenCalledOnce()
    expect(auth.status.value).toBe('signing-in')
  })

  it('shares an in-flight restore between startup and a login click', async () => {
    const restored = deferred<null>()
    adapters.restore.mockReturnValue(restored.promise)
    const { useYunlefunAuth } = await import('../apps/web/app/composables/useYunlefunAuth')
    const auth = useYunlefunAuth()
    const startup = auth.initialize()
    const login = auth.signIn()
    await vi.waitFor(() => expect(adapters.restore).toHaveBeenCalledOnce())

    expect(auth.status.value).toBe('checking')
    expect(adapters.start).not.toHaveBeenCalled()
    restored.resolve(null)
    await Promise.all([startup, login])

    expect(adapters.restore).toHaveBeenCalledOnce()
    expect(adapters.start).toHaveBeenCalledOnce()
  })

  it('publishes the busy state while authorization redirect is starting', async () => {
    const authorization = deferred<null>()
    adapters.start.mockReturnValue(authorization.promise)
    const { useYunlefunAuth } = await import('../apps/web/app/composables/useYunlefunAuth')
    const auth = useYunlefunAuth()
    const login = auth.signIn()
    await vi.waitFor(() => expect(adapters.start).toHaveBeenCalledOnce())

    expect(auth.status.value).toBe('signing-in')
    authorization.resolve(null)
    await login
  })

  it('adopts a Web callback without first restoring a session', async () => {
    window.history.replaceState({}, '', '/auth/callback?code=callback-code')
    const result = { ok: true, code: 'callback-code' }
    adapters.consumeInitial.mockResolvedValue(result)
    const { useYunlefunAuth } = await import('../apps/web/app/composables/useYunlefunAuth')
    const auth = useYunlefunAuth()

    await Promise.all([auth.initialize(), auth.initialize()])

    expect(adapters.consumeInitial).toHaveBeenCalledOnce()
    expect(adapters.adopt).toHaveBeenCalledExactlyOnceWith(result)
    expect(adapters.restore).not.toHaveBeenCalled()
    expect(auth.isAuthenticated.value).toBe(true)
    await expect(auth.getAccessToken()).resolves.toBe('access-token-1')
    expect(navigate).toHaveBeenCalledWith('/my', { replace: true })
  })

  it('never adopts a native callback, including a trailing slash and fragment', async () => {
    window.history.replaceState({}, '', '/auth/callback/?platform=native#sso-result=native-result')
    const { useYunlefunAuth } = await import('../apps/web/app/composables/useYunlefunAuth')
    const auth = useYunlefunAuth()

    await auth.initialize()

    expect(adapters.consumeInitial).not.toHaveBeenCalled()
    expect(adapters.restore).not.toHaveBeenCalled()
    expect(adapters.adopt).not.toHaveBeenCalled()
    expect(auth.status.value).toBe('idle')
    expect(auth.configurationMessage.value).toBe('')
    expect(window.location.hash).toBe('')
    expect(navigate).not.toHaveBeenCalled()
  })

  it('keeps a native result available after scrubbing the address and permits later Web sign-in', async () => {
    const callback = 'https://cook.yunyoujun.cn/auth/callback?platform=native#ylf_sso=synthetic_return'
    const location = new URL(callback)
    const replaceState = vi.fn((_state: unknown, _title: string, path: string) => {
      location.href = new URL(path, location).href
    })
    vi.stubGlobal('window', { location, history: { state: {}, replaceState } })
    const { useYunlefunAuth } = await import('../apps/web/app/composables/useYunlefunAuth')
    const auth = useYunlefunAuth()

    await auth.initialize()
    await auth.initialize()

    expect(auth.nativeReturnLink.value).toBe(callback)
    expect(location.hash).toBe('')
    expect(replaceState).toHaveBeenCalledOnce()
    expect(adapters.consumeInitial).not.toHaveBeenCalled()
    expect(adapters.restore).not.toHaveBeenCalled()
    expect(adapters.adopt).not.toHaveBeenCalled()

    auth.clearNativeReturnLink()
    location.pathname = '/my'
    location.search = ''
    await auth.signIn()

    expect(auth.nativeReturnLink.value).toBe('')
    expect(adapters.restore).toHaveBeenCalledOnce()
    expect(adapters.start).toHaveBeenCalledOnce()
  })
})

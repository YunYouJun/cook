import type { BrowserAuthClient } from '@yunlefun/auth'
import type { YunlefunSsoConfig } from '../apps/web/app/utils/yunlefunSsoConfig'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createCookBrowserAuthClient,
  createOidcIdentityAdapter,
  createWebYunlefunAuthorizationAdapter,
  normalizeOidcAccount,
} from '../apps/web/app/adapters/yunlefunAuth'

const config: YunlefunSsoConfig = {
  clientId: 'cook-web',
  issuer: 'https://auth.yunle.fun/api/auth',
  redirectUri: 'https://cook.yunyoujun.cn/auth/callback',
  resource: 'https://api.yunle.fun',
  scope: 'openid profile email offline_access',
}

describe('web OAuth 2.1 authorization and identity adapters', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })

  it('starts an OAuth 2.1 redirect with the configured client, resource, and callback', async () => {
    const navigated: string[] = []
    const client = createCookBrowserAuthClient(config, {
      navigate: url => navigated.push(url),
    })
    const readAcquisition = vi.fn(() => null)
    const adapter = createWebYunlefunAuthorizationAdapter(client, { readAcquisition })

    await expect(adapter.start()).resolves.toBeNull()
    expect(readAcquisition).toHaveBeenCalledOnce()
    expect(navigated).toHaveLength(1)
    const authUrl = new URL(navigated[0]!)
    expect(authUrl.origin + authUrl.pathname).toBe('https://auth.yunle.fun/api/auth/oauth2/authorize')
    expect(authUrl.searchParams.get('client_id')).toBe('cook-web')
    expect(authUrl.searchParams.get('redirect_uri')).toBe('https://cook.yunyoujun.cn/auth/callback')
    expect(authUrl.searchParams.get('resource')).toBe('https://api.yunle.fun')
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256')
  })

  it('defaults to sessionStorage so concurrent tabs do not clobber rotating refresh tokens and clears legacy localStorage sessions', () => {
    const legacyKey = `ylf:auth:v1:session:${config.clientId}`
    localStorage.setItem(legacyKey, JSON.stringify({ accessToken: 'legacy-token' }))

    const client = createCookBrowserAuthClient(config)
    client.setSession({
      accessToken: 'a'.repeat(32),
      refreshToken: 'r'.repeat(32),
      expiresAt: Date.now() + 60_000,
    })

    expect(localStorage.getItem(legacyKey)).toBeNull()
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBeGreaterThan(0)
  })

  it('skips userinfo fetches during restore when no OAuth session is stored', async () => {
    const fetchUserInfo = vi.fn()
    const fakeClient = {
      getSession: () => null,
      fetchUserInfo,
    } as unknown as BrowserAuthClient
    const identity = createOidcIdentityAdapter(fakeClient)

    await expect(identity.restore()).resolves.toBeNull()
    expect(fetchUserInfo).not.toHaveBeenCalled()
  })

  it('restores and normalizes OIDC userinfo when a stored session exists', async () => {
    const fakeClient = {
      getSession: () => ({
        accessToken: 'a'.repeat(32),
        refreshToken: 'r'.repeat(32),
        expiresAt: Date.now() + 3_600_000,
      }),
      fetchUserInfo: vi.fn(async () => ({
        userId: 'user-42',
        name: '云游君',
        preferredUsername: 'yunyoujun',
        picture: 'https://avatars.yunle.fun/u42.png',
        raw: {},
      })),
    } as unknown as BrowserAuthClient
    const identity = createOidcIdentityAdapter(fakeClient)

    await expect(identity.restore()).resolves.toEqual({
      uid: 'user-42',
      displayName: '云游君',
      avatarUrl: 'https://avatars.yunle.fun/u42.png',
    })
  })

  it('delegates signOut to browser client logout', async () => {
    const logout = vi.fn(() => 'https://auth.yunle.fun/logout')
    const fakeClient = {
      logout,
    } as unknown as BrowserAuthClient
    const identity = createOidcIdentityAdapter(fakeClient)

    await expect(identity.signOut()).resolves.toBeUndefined()
    expect(logout).toHaveBeenCalledWith({ localOnly: false })
  })

  it('maps callback access_denied errors to controller failure reason', async () => {
    const fakeClient = {
      completeCallback: vi.fn(async () => ({ ok: false, error: 'access_denied' })),
    } as unknown as BrowserAuthClient
    const adapter = createWebYunlefunAuthorizationAdapter(fakeClient)

    await expect(adapter.consumeInitial()).resolves.toEqual({
      ok: false,
      reason: 'access_denied',
    })
  })

  it('falls back to preferredUsername, email, or uid prefix when normalizing userinfo', () => {
    expect(normalizeOidcAccount({ userId: 'abcdefgh12345', raw: {} })).toEqual({
      uid: 'abcdefgh12345',
      displayName: 'abcdefgh',
    })
    expect(normalizeOidcAccount({ userId: 'u1', preferredUsername: 'chef', raw: {} })).toEqual({
      uid: 'u1',
      displayName: 'chef',
    })
  })
})

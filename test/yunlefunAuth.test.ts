import type {
  YunlefunAccount,
  YunlefunAuthorizationAdapter,
  YunlefunAuthorizationSuccess,
  YunlefunIdentityAdapter,
} from '../apps/web/app/utils/yunlefunAuth'
import { describe, expect, it } from 'vitest'
import {
  createYunlefunAuthController,
} from '../apps/web/app/utils/yunlefunAuth'

const authorization: YunlefunAuthorizationSuccess = {
  ok: true,
  session: {
    accessToken: 'access-token-1',
    refreshToken: 'refresh-token-1',
    expiresAt: Date.now() + 3_600_000,
  },
  tokens: {
    accessToken: 'access-token-1',
    refreshToken: 'refresh-token-1',
    tokenType: 'Bearer',
    expiresIn: 3600,
    scope: ['openid', 'profile', 'email', 'offline_access'],
  },
  returnTo: '/my',
  callback: {
    ok: true,
    code: 'c'.repeat(43),
    state: 's'.repeat(32),
    codeVerifier: 'v'.repeat(43),
    issuer: 'https://auth.yunle.fun/api/auth',
    clientId: 'cook-web',
    redirectUri: 'https://cook.yunyoujun.cn/auth/callback',
    scope: ['openid', 'profile', 'email', 'offline_access'],
    returnTo: '/my',
  },
}

const account: YunlefunAccount = {
  displayName: '云游君',
  uid: 'user-1',
}

describe('yunlefun auth controller', () => {
  it('adopts an initial authorization result through its public state', async () => {
    const web = fakeAuthorizationAdapter(authorization)
    const identity = fakeIdentityAdapter()
    const controller = createYunlefunAuthController({
      identity,
      authorization: web,
    })

    await controller.initialize()

    expect(controller.snapshot()).toEqual({
      account,
      errorMessage: '',
      status: 'signed-in',
    })
    expect(identity.adopted).toEqual([authorization])
  })

  it('starts authorization through the supplied OIDC adapter', async () => {
    const web = fakeAuthorizationAdapter()
    const controller = createYunlefunAuthController({
      authorization: web,
      identity: fakeIdentityAdapter(),
    })

    await controller.signIn()

    expect(web.started).toBe(1)
    expect(controller.snapshot().status).toBe('signing-in')
  })

  it('clears both the identity session and public account on sign-out', async () => {
    const identity = fakeIdentityAdapter(account)
    const controller = createYunlefunAuthController({
      identity,
      authorization: fakeAuthorizationAdapter(),
    })
    await controller.initialize()

    await controller.signOut()

    expect(identity.signOutCount).toBe(1)
    expect(controller.snapshot()).toEqual({
      account: null,
      errorMessage: '',
      status: 'signed-out',
    })
  })

  it('keeps the authenticated account visible when sign-out fails', async () => {
    const identity = fakeIdentityAdapter(account)
    identity.signOut = async () => {
      identity.signOutCount += 1
      throw new Error('remote sign-out failed')
    }
    const controller = createYunlefunAuthController({
      identity,
      authorization: fakeAuthorizationAdapter(),
    })
    await controller.initialize()

    await expect(controller.signOut()).resolves.toBeUndefined()

    expect(controller.snapshot()).toEqual({
      account,
      errorMessage: '退出登录失败，请稍后重试',
      status: 'error',
    })
  })

  it('stops advertising an authenticated session while sign-out is pending', async () => {
    const identity = fakeIdentityAdapter(account)
    let finish!: () => void
    identity.signOut = () => new Promise<void>((resolve) => {
      finish = resolve
    })
    const controller = createYunlefunAuthController({ identity, authorization: fakeAuthorizationAdapter() })
    await controller.initialize()
    const pending = controller.signOut()
    expect(controller.snapshot().status).toBe('checking')
    finish()
    await pending
    expect(controller.snapshot().status).toBe('signed-out')
  })

  it('adopts an authorization delivered explicitly', async () => {
    const identity = fakeIdentityAdapter()
    const controller = createYunlefunAuthController({
      identity,
      authorization: fakeAuthorizationAdapter(),
    })
    await controller.initialize()

    await controller.handleAuthorization(authorization)

    expect(identity.adopted).toEqual([authorization])
    expect(controller.snapshot().status).toBe('signed-in')
  })

  it('maps access_denied and not_authenticated failures properly', async () => {
    const denied = createYunlefunAuthController({
      identity: fakeIdentityAdapter(),
      authorization: fakeAuthorizationAdapter({ ok: false, reason: 'access_denied' }),
    })
    await denied.initialize()
    expect(denied.snapshot()).toEqual({
      account: null,
      errorMessage: '登录授权已取消',
      status: 'error',
    })

    const signedOut = createYunlefunAuthController({
      identity: fakeIdentityAdapter(),
      authorization: fakeAuthorizationAdapter({ ok: false, reason: 'not_authenticated' }),
    })
    await signedOut.initialize()
    expect(signedOut.snapshot()).toEqual({
      account: null,
      errorMessage: '',
      status: 'signed-out',
    })
  })
})

function fakeAuthorizationAdapter(
  initial: YunlefunAuthorizationResult | null = null,
  startedResult: YunlefunAuthorizationResult | null = null,
): YunlefunAuthorizationAdapter & { started: number } {
  return {
    started: 0,
    async consumeInitial() {
      return initial
    },
    async start() {
      this.started += 1
      return startedResult
    },
  }
}

function fakeIdentityAdapter(restored: YunlefunAccount | null = null): YunlefunIdentityAdapter & {
  adopted: YunlefunAuthorizationSuccess[]
  signOutCount: number
} {
  return {
    adopted: [],
    signOutCount: 0,
    async adopt(nextAuthorization) {
      this.adopted.push(nextAuthorization)
      return account
    },
    async restore() {
      return restored
    },
    async signOut() {
      this.signOutCount += 1
    },
  }
}

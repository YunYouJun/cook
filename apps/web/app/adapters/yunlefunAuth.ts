import type {
  AuthFetch,
  AuthStorage,
  BrowserAuthClient,
  VerifiedUserInfo,
} from '@yunlefun/auth'
import type { AcquisitionContext } from '~/utils/acquisition'
import type {
  YunlefunAccount,
  YunlefunAuthorizationAdapter,
  YunlefunAuthorizationFailureReason,
  YunlefunIdentityAdapter,
} from '~/utils/yunlefunAuth'
import type { YunlefunSsoConfig } from '~/utils/yunlefunSsoConfig'
import { createBrowserAuthClient } from '@yunlefun/auth'
import { readCookAcquisition } from '~/utils/acquisition'

export interface WebAuthClientDependencies {
  fetch?: AuthFetch
  navigate?: (url: string) => void
  readAcquisition?: () => AcquisitionContext | null
  storage?: AuthStorage | null
  transactionStorage?: AuthStorage
}

export function createCookBrowserAuthClient(
  config: YunlefunSsoConfig,
  dependencies: WebAuthClientDependencies = {},
): BrowserAuthClient {
  if (dependencies.storage === undefined && typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(`ylf:auth:v1:session:${config.clientId}`)
    }
    catch {
      // Ignore storage access errors in restricted browser contexts.
    }
  }
  return createBrowserAuthClient({
    clientId: config.clientId,
    issuer: config.issuer,
    resource: config.resource,
    redirectUri: config.redirectUri,
    scope: config.scope,
    storage: dependencies.storage !== undefined ? dependencies.storage : safeWebStorage('sessionStorage'),
    transactionStorage: dependencies.transactionStorage ?? safeWebStorage('sessionStorage'),
    autoLogin: 'off',
    stripPlaceholderEmail: true,
    ...(dependencies.fetch ? { fetch: dependencies.fetch } : {}),
    ...(dependencies.navigate ? { navigate: dependencies.navigate } : {}),
  })
}

export function createWebYunlefunAuthorizationAdapter(
  client: BrowserAuthClient,
  dependencies: Pick<WebAuthClientDependencies, 'readAcquisition'> = {},
): YunlefunAuthorizationAdapter {
  const readAcquisition = dependencies.readAcquisition ?? readCookAcquisition

  return {
    consumeInitial: async () => {
      const result = await client.completeCallback()
      if (!result)
        return null
      if (result.ok)
        return result
      return {
        ok: false,
        reason: mapOidcErrorReason(result.error),
      }
    },
    start: async () => {
      readAcquisition()
      await client.login()
      return null
    },
  }
}

export function createOidcIdentityAdapter(client: BrowserAuthClient): YunlefunIdentityAdapter {
  return {
    adopt: async (authorization) => {
      if (client.getSession()?.accessToken !== authorization.session.accessToken)
        client.setSession(authorization.session)
      const user = await client.fetchUserInfo()
      return normalizeOidcAccount(user)
    },
    restore: async () => {
      if (!client.getSession()?.accessToken)
        return null
      const user = await client.fetchUserInfo()
      return normalizeOidcAccount(user)
    },
    signOut: async () => {
      client.logout({ localOnly: false })
    },
  }
}

export function normalizeOidcAccount(user: VerifiedUserInfo | null | undefined): YunlefunAccount | null {
  const uid = firstString(user?.userId)
  if (!user || !uid)
    return null

  const displayName = firstString(
    user.name,
    user.nickname,
    user.preferredUsername,
    user.email,
    uid.slice(0, 8),
  ) ?? uid.slice(0, 8)
  const avatarUrl = firstString(user.picture)

  return {
    uid,
    displayName,
    ...(avatarUrl ? { avatarUrl } : {}),
  }
}

function mapOidcErrorReason(error: string): YunlefunAuthorizationFailureReason {
  if (error === 'access_denied')
    return 'access_denied'
  if (error === 'login_required' || error === 'interaction_required' || error === 'consent_required')
    return 'not_authenticated'
  if (error === 'invalid_request' || error === 'unauthorized_client' || error === 'unsupported_response_type' || error === 'invalid_scope')
    return 'invalid_request'
  return 'server_error'
}

function safeWebStorage(kind: 'localStorage' | 'sessionStorage'): AuthStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window[kind]
  }
  catch {
    return undefined
  }
}

function firstString(...values: unknown[]): string | undefined {
  return values.find(value => typeof value === 'string' && value.trim())?.toString().trim()
}

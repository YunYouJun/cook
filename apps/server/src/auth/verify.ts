import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'

export const IDENTITY_URL = 'https://auth.yunle.fun/api/auth/oauth2/userinfo'
export const ACCOUNT_URL = 'https://api.yunle.fun/v1/account/me'
export const LEGACY_CLOUDBASE_ENV_ID = 'yunlefun-8g7ybcxc7345c490'
export const LEGACY_CLOUDBASE_IDENTITY_URL = `https://${LEGACY_CLOUDBASE_ENV_ID}.api.tcloudbasegateway.com/auth/v1/user/me`
export const LEGACY_CLOUDBASE_ACCOUNT_URL = `https://${LEGACY_CLOUDBASE_ENV_ID}.api.tcloudbasegateway.com/v1/functions/account-api`
const AUTH_TIMEOUT_MS = 5000
const ANON_UIDS = new Set(['', 'anon', 'anonymous', 'service_account'])

export class LoginRequiredError extends Error {
  constructor(message = 'login_required') {
    super(message)
    this.name = 'LoginRequiredError'
  }
}

export class UpstreamUnavailableError extends Error {
  constructor(message = 'upstream_unavailable') {
    super(message)
    this.name = 'UpstreamUnavailableError'
  }
}

export type AuthProviderKind = 'oidc' | 'cloudbase'

export interface VerifiedIdentity {
  uid: string
  authProvider: AuthProviderKind
}

export interface AuthDependencies {
  fetchImpl?: typeof fetch
  identityUrl?: string
  accountUrl?: string
  legacyIdentityUrl?: string
  legacyAccountUrl?: string
  allowLegacyCloudBaseAuth?: boolean
}

export interface VerifiedAccountMembership {
  isActive: boolean
  expireAt: number | null
}

export interface InternalAccountClient {
  isAccountRestricted: (uid: string) => Promise<boolean>
  readMembershipByUid: (uid: string, now: number) => Promise<VerifiedAccountMembership>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function extractBearerToken(headers: Headers): string {
  const raw = headers.get('authorization')
  if (!raw || raw.includes(','))
    return ''
  const match = raw.trim().match(/^Bearer\s+(\S+)$/i)
  const token = match ? match[1] : ''
  if (!token || Buffer.byteLength(token, 'utf8') > 16_384 || !/^[\x21-\x7E]+$/.test(token))
    return ''
  return token
}

export async function fixedAuthFetch(
  url: string,
  token: string,
  fetchImpl: typeof fetch = globalThis.fetch,
  init: RequestInit = { method: 'GET' },
): Promise<Response> {
  const http = await fetchImpl(url, {
    ...init,
    headers: {
      ...(init.headers && typeof init.headers === 'object' && !Array.isArray(init.headers) ? init.headers : {}),
      Authorization: `Bearer ${token}`,
    },
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
  })
  if (http.redirected || (http.url && http.url !== url))
    throw new LoginRequiredError('redirect_rejected')
  return http
}

export async function boundedJson(http: Response, maximum: number): Promise<unknown> {
  const declared = http.headers.get('content-length')
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > maximum))
    return null
  if (!http.body)
    return null
  const reader = http.body.getReader()
  let length = 0
  const chunks: Buffer[] = []
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done)
        break
      length += value.byteLength
      if (length > maximum)
        return null
      chunks.push(Buffer.from(value))
    }
  }
  finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }
  catch {
    return null
  }
}

export function verifiedOidcUid(profile: unknown): string {
  if (!isRecord(profile) || typeof profile.sub !== 'string' || !/^[\w.:-]{1,256}$/.test(profile.sub))
    return ''
  const normalized = profile.sub.trim()
  if (ANON_UIDS.has(normalized.toLowerCase()) || profile.is_anonymous === true || profile.isAnonymous === true || profile.role === 'anonymous')
    return ''
  if (isRecord(profile.user_metadata) && (profile.user_metadata.is_anonymous === true || profile.user_metadata.isAnonymous === true))
    return ''
  if (profile.status !== undefined && (typeof profile.status !== 'string' || !['ACTIVE', 'DEFAULT'].includes(profile.status.toUpperCase())))
    return ''
  return normalized
}

export async function verifyUserIdentity(
  token: string,
  deps: AuthDependencies = {},
): Promise<VerifiedIdentity> {
  if (!token)
    throw new LoginRequiredError()
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const url = deps.identityUrl ?? IDENTITY_URL
  let http: Response
  try {
    http = await fixedAuthFetch(url, token, fetchImpl)
  }
  catch (error) {
    if (error instanceof LoginRequiredError)
      throw error
    throw new UpstreamUnavailableError('identity_fetch_failed')
  }

  if (http.status === 400 || http.status === 401 || http.status === 403) {
    if (deps.allowLegacyCloudBaseAuth === true) {
      const legacyUrl = deps.legacyIdentityUrl ?? LEGACY_CLOUDBASE_IDENTITY_URL
      let legacy: Response
      try {
        legacy = await fixedAuthFetch(legacyUrl, token, fetchImpl)
      }
      catch (error) {
        if (error instanceof LoginRequiredError)
          throw error
        throw new UpstreamUnavailableError('legacy_identity_fetch_failed')
      }
      if (legacy.status === 400 || legacy.status === 401 || legacy.status === 403)
        throw new LoginRequiredError()
      if (!legacy.ok)
        throw new UpstreamUnavailableError(`legacy_identity_status_${legacy.status}`)
      const legacyProfile = await boundedJson(legacy, 262_144)
      const legacyUid = verifiedOidcUid(legacyProfile)
      if (!legacyUid)
        throw new LoginRequiredError()
      return { uid: legacyUid, authProvider: 'cloudbase' }
    }
    throw new LoginRequiredError()
  }

  if (!http.ok)
    throw new UpstreamUnavailableError(`identity_status_${http.status}`)
  const profile = await boundedJson(http, 262_144)
  const uid = verifiedOidcUid(profile)
  if (!uid)
    throw new LoginRequiredError()
  return { uid, authProvider: 'oidc' }
}

export async function verifyOidcIdentity(
  token: string,
  deps: AuthDependencies = {},
): Promise<string> {
  const verified = await verifyUserIdentity(token, deps)
  return verified.uid
}

function parseAccountMembershipPayload(account: unknown, now: number): VerifiedAccountMembership {
  if (isRecord(account) && account.code === 'login_required')
    throw new LoginRequiredError()
  const membership = isRecord(account) ? account.membership : undefined
  if (!isRecord(membership) || typeof membership.isActive !== 'boolean'
    || (membership.expireAt !== null && (!Number.isSafeInteger(membership.expireAt) || (membership.expireAt as number) < 0))) {
    throw new UpstreamUnavailableError('account_invalid_response')
  }
  const active = membership.isActive === true && Number.isSafeInteger(membership.expireAt) && (membership.expireAt as number) > now
  return {
    isActive: active,
    expireAt: Number.isSafeInteger(membership.expireAt) ? (membership.expireAt as number) : null,
  }
}

export async function verifyAccountMembership(
  token: string,
  now: number,
  deps: AuthDependencies = {},
  authProvider: AuthProviderKind = 'oidc',
): Promise<VerifiedAccountMembership> {
  if (!token)
    throw new LoginRequiredError()
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const useLegacy = authProvider === 'cloudbase'
  const url = useLegacy ? (deps.legacyAccountUrl ?? LEGACY_CLOUDBASE_ACCOUNT_URL) : (deps.accountUrl ?? ACCOUNT_URL)
  let http: Response
  try {
    http = useLegacy
      ? await fixedAuthFetch(url, token, fetchImpl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'getAccount' }),
        })
      : await fixedAuthFetch(url, token, fetchImpl)
  }
  catch (error) {
    if (error instanceof LoginRequiredError)
      throw error
    throw new UpstreamUnavailableError('account_fetch_failed')
  }
  if (http.status === 400 || http.status === 401 || http.status === 403)
    throw new LoginRequiredError()
  if (!http.ok)
    throw new UpstreamUnavailableError(`account_status_${http.status}`)
  const account = await boundedJson(http, 16_384)
  return parseAccountMembershipPayload(account, now)
}

export function createInternalAccountClient(options: {
  baseUrl?: string
  internalToken?: string
  fetchImpl?: typeof fetch
}): InternalAccountClient | null {
  const baseUrl = (options.baseUrl ?? '').trim().replace(/\/+$/, '')
  const internalToken = (options.internalToken ?? '').trim()
  if (!baseUrl || !internalToken)
    return null

  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  return {
    async isAccountRestricted(uid: string): Promise<boolean> {
      const encodedUid = encodeURIComponent(uid)
      const url = `${baseUrl}/v1/admin/accounts/${encodedUid}/access`
      let http: Response
      try {
        http = await fixedAuthFetch(url, internalToken, fetchImpl)
      }
      catch (error) {
        if (error instanceof LoginRequiredError)
          throw new UpstreamUnavailableError('internal_access_redirect')
        throw new UpstreamUnavailableError('internal_access_fetch_failed')
      }
      if (!http.ok)
        throw new UpstreamUnavailableError(`internal_access_status_${http.status}`)
      const payload = await boundedJson(http, 16_384)
      if (!isRecord(payload) || typeof payload.restricted !== 'boolean')
        throw new UpstreamUnavailableError('internal_access_invalid_response')
      return payload.restricted === true
        || payload.state === 'deletion_pending'
        || payload.state === 'deletion_finalizing'
        || payload.state === 'admin_banned'
    },

    async readMembershipByUid(uid: string, now: number): Promise<VerifiedAccountMembership> {
      const encodedUid = encodeURIComponent(uid)
      const url = `${baseUrl}/v1/admin/accounts/${encodedUid}`
      let http: Response
      try {
        http = await fixedAuthFetch(url, internalToken, fetchImpl)
      }
      catch (error) {
        if (error instanceof LoginRequiredError)
          throw new UpstreamUnavailableError('internal_account_redirect')
        throw new UpstreamUnavailableError('internal_account_fetch_failed')
      }
      if (!http.ok)
        throw new UpstreamUnavailableError(`internal_account_status_${http.status}`)
      const payload = await boundedJson(http, 16_384)
      return parseAccountMembershipPayload(payload, now)
    },
  }
}

export function verifyOwnerDigest(uid: string, headerDigest?: string, bodyDigest?: unknown): boolean {
  const expected = createHash('sha256').update(uid).digest('hex')
  if (headerDigest !== undefined && headerDigest !== expected)
    return false
  if (bodyDigest !== undefined && bodyDigest !== expected)
    return false
  return true
}

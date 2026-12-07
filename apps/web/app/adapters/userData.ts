import type { UserDataRemote } from '~/utils/userDataSync'
import { UserDataSyncError } from '~/utils/userDataSync'

export type UserDataFunctionCaller = (name: string, data: Record<string, unknown>) => Promise<unknown>

export const USER_DATA_FUNCTION = 'cook-user-data'
export const USER_DATA_API_BASE = 'https://api.yunle.fun/v1/cook/user-data'

interface FunctionResult {
  code?: string
  document?: unknown
  ok?: boolean
  protocolVersion?: number
}

function throwFunctionFailure(code: unknown): void {
  if (code === 'MEMBERSHIP_REQUIRED')
    throw new UserDataSyncError('membership_required')
  if (code === 'LOGIN_REQUIRED')
    throw new UserDataSyncError('login_required')
  if (code === 'SESSION_CHANGED')
    throw new UserDataSyncError('cancelled')
  if (typeof code === 'string' && ['INVALID_REMOTE', 'INVALID_DOCUMENT', 'DOCUMENT_LIMIT', 'UNKNOWN_ACTION'].includes(code))
    throw new UserDataSyncError('invalid_remote')
}

async function computeOwnerDigest(uid: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(uid))
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function sendUserDataRestRequest(
  path: string,
  method: 'GET' | 'POST',
  token: string,
  ownerDigest: string,
  body?: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
): Promise<FunctionResult> {
  const headers: Record<string, string> = {
    'Authorization': `Bearer ${token}`,
    'X-Cook-Owner-Digest': ownerDigest,
  }
  if (method === 'POST')
    headers['Content-Type'] = 'application/json'

  const response = await fetcher(`${USER_DATA_API_BASE}${path}`, {
    method,
    headers,
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
    ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
  })

  if (!response.ok) {
    const failure = await response.json().catch(() => null) as FunctionResult | null
    const inferredCode = failure?.code ?? (response.status === 401
      ? 'LOGIN_REQUIRED'
      : response.status === 403
        ? 'MEMBERSHIP_REQUIRED'
        : response.status === 409
          ? 'SESSION_CHANGED'
          : undefined)
    throwFunctionFailure(inferredCode)
    throw new Error(`${USER_DATA_API_BASE}${path} failed: ${inferredCode ?? response.status}`)
  }

  const result = await response.json().catch(() => null) as FunctionResult | null
  throwFunctionFailure(result?.code)
  if (!result || result.ok !== true)
    throw new Error(`${USER_DATA_API_BASE}${path} failed: ${result?.code ?? 'unknown'}`)
  return result
}

export async function requestUserDataCapabilitiesHttp(ownerDigest: string, token: string, fetcher: typeof fetch = fetch): Promise<FunctionResult> {
  return sendUserDataRestRequest('/capabilities', 'GET', token, ownerDigest, undefined, fetcher)
}

export async function getUserDataHttp(ownerDigest: string, token: string, fetcher: typeof fetch = fetch): Promise<FunctionResult> {
  return sendUserDataRestRequest('', 'GET', token, ownerDigest, undefined, fetcher)
}

export async function syncUserDataHttp(
  ownerDigest: string,
  document: Record<string, unknown>,
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<FunctionResult> {
  return sendUserDataRestRequest('/sync', 'POST', token, ownerDigest, { document }, fetcher)
}

/**
 * REST client for `/v1/cook/user-data*`, used by authenticated Web sessions.
 */
export function createHttpUserDataRemote(getToken: () => Promise<string>, fetcher: typeof fetch = fetch): UserDataRemote {
  return {
    read: async (uid) => {
      const owner = await computeOwnerDigest(uid)
      const capsToken = await getToken()
      const caps = await requestUserDataCapabilitiesHttp(owner, capsToken, fetcher)
      if (caps.protocolVersion !== 2)
        throw new UserDataSyncError('invalid_remote')
      const getTokenValue = await getToken()
      const res = await getUserDataHttp(owner, getTokenValue, fetcher)
      if (res.protocolVersion !== undefined && res.protocolVersion !== 2)
        throw new UserDataSyncError('invalid_remote')
      return res.document ?? null
    },
    write: async (uid, document) => {
      const owner = await computeOwnerDigest(uid)
      const token = await getToken()
      const res = await syncUserDataHttp(owner, { ...document }, token, fetcher)
      if (res.protocolVersion !== 2 || !res.document)
        throw new UserDataSyncError('invalid_remote')
      return res.document
    },
  }
}

/**
 * Talks to the `cook-user-data` cloud function, which stores one document per
 * account. The function takes the account from the verified session, so the
 * client never names a uid.
 */
export function createUserDataRemote(callFunction: UserDataFunctionCaller): UserDataRemote {
  async function call(data: Record<string, unknown>): Promise<FunctionResult> {
    let result: FunctionResult | null
    try {
      result = await callFunction(USER_DATA_FUNCTION, data) as FunctionResult | null
    }
    catch (error) {
      if (error && typeof error === 'object' && 'code' in error)
        throwFunctionFailure(error.code)
      throw error
    }
    throwFunctionFailure(result?.code)
    if (!result || result.ok !== true)
      throw new Error(`${USER_DATA_FUNCTION} failed: ${result?.code ?? 'unknown'}`)
    return result
  }

  return {
    read: async (uid) => {
      const owner = await computeOwnerDigest(uid)
      if ((await call({ action: 'capabilities', ownerDigest: owner })).protocolVersion !== 2)
        throw new UserDataSyncError('invalid_remote')
      return (await call({ action: 'get', ownerDigest: owner })).document ?? null
    },
    write: async (uid, document) => {
      const result = await call({ action: 'sync', ownerDigest: await computeOwnerDigest(uid), document: { ...document } })
      if (result.protocolVersion !== 2 || !result.document)
        throw new UserDataSyncError('invalid_remote')
      return result.document
    },
  }
}

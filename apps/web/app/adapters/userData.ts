import type { UserDataRemote } from '~/utils/userDataSync'
import { UserDataSyncError } from '~/utils/userDataSync'

export type UserDataFunctionCaller = (name: string, data: Record<string, unknown>) => Promise<unknown>

export const USER_DATA_FUNCTION = 'cook-user-data'

interface FunctionResult {
  code?: string
  document?: unknown
  ok?: boolean
  protocolVersion?: number
}

export async function postUserDataHttp(data: Record<string, unknown>, token: string): Promise<unknown> {
  const response = await fetch(`https://api.yunle.fun/${USER_DATA_FUNCTION}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify(data),
  })
  if (response.ok)
    return response.json()

  const failure = await response.json().catch(() => null)
  return { ok: false, code: failure?.code ?? (response.status === 401 ? 'LOGIN_REQUIRED' : undefined) }
}

/**
 * Talks to the `cook-user-data` cloud function, which stores one document per
 * account. The function takes the account from the verified session, so the
 * client never names a uid.
 */
export function createUserDataRemote(callFunction: UserDataFunctionCaller): UserDataRemote {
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

  async function ownerDigest(uid: string): Promise<string> {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(uid))
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
  }

  return {
    read: async (uid) => {
      const owner = await ownerDigest(uid)
      if ((await call({ action: 'capabilities', ownerDigest: owner })).protocolVersion !== 2)
        throw new UserDataSyncError('invalid_remote')
      return (await call({ action: 'get', ownerDigest: owner })).document ?? null
    },
    write: async (uid, document) => {
      const result = await call({ action: 'sync', ownerDigest: await ownerDigest(uid), document: { ...document } })
      if (result.protocolVersion !== 2 || !result.document)
        throw new UserDataSyncError('invalid_remote')
      return result.document
    },
  }
}

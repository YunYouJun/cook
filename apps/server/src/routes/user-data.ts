import type { Context, Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { AuthDependencies, InternalAccountClient } from '../auth/verify.js'
import type { CookServerStore, UserDataMergeOutcome } from '../storage/types.js'
import { Buffer } from 'node:buffer'
import { timingSafeEqual } from 'node:crypto'
import {
  extractBearerToken,
  LoginRequiredError,
  UpstreamUnavailableError,
  verifyAccountMembership,
  verifyOwnerDigest,
  verifyUserIdentity,
} from '../auth/verify.js'
import { requireCloudfunction } from '../lib/repo-paths.js'
import { setLegacyHeadersOnContext } from './standards.js'

const USER_DATA_VERSION = 1
const MAX_DOCUMENT_BYTES = 256 * 1024
const LIST_LIMITS = {
  favorites: 5000,
  favoriteRemovals: 1000,
  histories: 500,
  historyRemovals: 1000,
} as const

interface SharedUserDataModule {
  normalizeUserData: (value: unknown) => Record<string, unknown>
  mergeUserData: (a: Record<string, unknown>, b: Record<string, unknown>, now: number) => Record<string, unknown>
}

const { normalizeUserData, mergeUserData } = requireCloudfunction<SharedUserDataModule>('cook-user-data/user-data.cjs')

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function readDocument(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value) || value.version !== USER_DATA_VERSION)
    return null
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_DOCUMENT_BYTES)
    return null

  const document: Record<string, unknown> = { version: USER_DATA_VERSION }
  for (const [key, limit] of Object.entries(LIST_LIMITS)) {
    const list = value[key] ?? []
    if (!Array.isArray(list) || list.length > limit || !list.every(isRecord))
      return null
    document[key] = list
  }
  const clearedAt = value.historyClearedAt ?? 0
  if (typeof clearedAt !== 'number' || !Number.isFinite(clearedAt) || clearedAt < 0)
    return null
  document.historyClearedAt = clearedAt
  return document
}

function stripMeta(doc: unknown): Record<string, unknown> | null {
  if (!isRecord(doc))
    return null
  const { _id, _openid, ...rest } = doc
  return rest
}

function statusForCode(code: string, restMode: boolean): ContentfulStatusCode {
  if (!restMode)
    return 200
  switch (code) {
    case 'LOGIN_REQUIRED':
      return 401
    case 'MEMBERSHIP_REQUIRED':
      return 403
    case 'SESSION_CHANGED':
      return 409
    case 'DOCUMENT_LIMIT':
      return 413
    case 'INTERNAL_ERROR':
      return 500
    default:
      return 400
  }
}

function safeTokenEqual(given: string | undefined, expected: string | undefined): boolean {
  if (!given || !expected)
    return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export interface UserDataRoutesOptions {
  store: CookServerStore
  authDeps?: AuthDependencies
  now?: () => number
  bridgeToken?: string
  internalAccountClient?: InternalAccountClient | null
  checkAccountDeletionBlocksSync?: (uid: string) => Promise<boolean>
}

export function registerUserDataRoutes(app: Hono, options: UserDataRoutesOptions): void {
  const now = options.now ?? Date.now
  const authDeps = options.authDeps ?? {}
  const internalClient = options.internalAccountClient ?? null
  const checkDeletion = options.checkAccountDeletionBlocksSync
    ?? (internalClient
      ? (uid: string) => internalClient.isAccountRestricted(uid)
      : async () => false)

  async function authenticateAndCheckMembership(c: Context, bodyDigest?: unknown): Promise<{ uid: string } | Response> {
    const restMode = c.req.path.startsWith('/v1/')
    const bridgeHeader = c.req.header('x-cook-bridge-token')
    const callerUid = c.req.header('x-cook-caller-uid')?.trim() ?? ''
    if (!restMode && options.bridgeToken && bridgeHeader !== undefined) {
      if (!safeTokenEqual(bridgeHeader, options.bridgeToken) || !/^[\w.:-]{1,256}$/.test(callerUid))
        throw new LoginRequiredError()
      if (!internalClient)
        throw new UpstreamUnavailableError('bridge_internal_account_unconfigured')
      const headerDigest = c.req.header('x-cook-owner-digest')
      if (!verifyOwnerDigest(callerUid, headerDigest, bodyDigest)) {
        return c.json({ ok: false, code: 'SESSION_CHANGED' }, statusForCode('SESSION_CHANGED', restMode))
      }
      if (await checkDeletion(callerUid))
        throw new LoginRequiredError()
      const membership = await internalClient.readMembershipByUid(callerUid, now())
      if (!membership.isActive)
        return c.json({ ok: false, code: 'MEMBERSHIP_REQUIRED' }, statusForCode('MEMBERSHIP_REQUIRED', restMode))
      return { uid: callerUid }
    }

    const token = extractBearerToken(c.req.raw.headers)
    if (!token)
      throw new LoginRequiredError()
    const verified = await verifyUserIdentity(token, authDeps)
    const headerDigest = c.req.header('x-cook-owner-digest')
    if (!verifyOwnerDigest(verified.uid, headerDigest, bodyDigest)) {
      return c.json({ ok: false, code: 'SESSION_CHANGED' }, statusForCode('SESSION_CHANGED', restMode))
    }
    if (await checkDeletion(verified.uid))
      throw new LoginRequiredError()
    const membership = await verifyAccountMembership(token, now(), authDeps, verified.authProvider)
    if (!membership.isActive)
      return c.json({ ok: false, code: 'MEMBERSHIP_REQUIRED' }, statusForCode('MEMBERSHIP_REQUIRED', restMode))
    return { uid: verified.uid }
  }

  async function performSync(uid: string, rawDocument: unknown): Promise<{ statusCode: string, payload: Record<string, unknown> }> {
    const document = readDocument(rawDocument)
    if (!document)
      return { statusCode: 'INVALID_DOCUMENT', payload: { ok: false, code: 'INVALID_DOCUMENT' } }

    const syncTime = now()
    const outcome: UserDataMergeOutcome = await options.store.mergeUserData(uid, document, syncTime, (previous, incoming, ts) => {
      const prevDoc = previous == null ? readDocument({ version: USER_DATA_VERSION }) : readDocument(stripMeta(previous))
      if (!prevDoc)
        return { ok: false, code: 'INVALID_REMOTE' }
      const merged = {
        version: USER_DATA_VERSION,
        ...mergeUserData(normalizeUserData(prevDoc), normalizeUserData(incoming), ts),
        updatedAt: ts,
      }
      if (!readDocument(merged))
        return { ok: false, code: 'DOCUMENT_LIMIT' }
      return { ok: true, document: merged, updatedAt: ts }
    })

    if (!outcome.ok)
      return { statusCode: outcome.code, payload: { ok: false, code: outcome.code } }

    if (await checkDeletion(uid))
      throw new LoginRequiredError()

    return {
      statusCode: 'OK',
      payload: {
        ok: true,
        protocolVersion: 2,
        document: outcome.document,
        updatedAt: outcome.updatedAt,
      },
    }
  }

  async function handleError(c: Context, error: unknown, restMode: boolean): Promise<Response> {
    if (error instanceof LoginRequiredError)
      return c.json({ ok: false, code: 'LOGIN_REQUIRED' }, statusForCode('LOGIN_REQUIRED', restMode))
    if (error instanceof UpstreamUnavailableError)
      return c.json({ ok: false, code: 'INTERNAL_ERROR' }, statusForCode('INTERNAL_ERROR', restMode))
    console.error(JSON.stringify({
      level: 'error',
      event: 'cook_user_data.request_failed',
      code: 'INTERNAL_ERROR',
    }))
    return c.json({ ok: false, code: 'INTERNAL_ERROR' }, statusForCode('INTERNAL_ERROR', restMode))
  }

  app.get('/v1/cook/user-data/capabilities', async (c) => {
    try {
      const auth = await authenticateAndCheckMembership(c)
      if (auth instanceof Response)
        return auth
      return c.json({ ok: true, protocolVersion: 2 })
    }
    catch (error) {
      return handleError(c, error, true)
    }
  })

  app.get('/v1/cook/user-data', async (c) => {
    try {
      const auth = await authenticateAndCheckMembership(c)
      if (auth instanceof Response)
        return auth
      const stored = await options.store.getUserData(auth.uid)
      return c.json({ ok: true, protocolVersion: 2, document: stripMeta(stored) })
    }
    catch (error) {
      return handleError(c, error, true)
    }
  })

  app.post('/v1/cook/user-data/sync', async (c) => {
    try {
      let body: unknown
      try {
        body = await c.req.json()
      }
      catch {
        return c.json({ ok: false, code: 'INVALID_DOCUMENT' }, 400)
      }
      if (!isRecord(body))
        return c.json({ ok: false, code: 'INVALID_DOCUMENT' }, 400)

      const auth = await authenticateAndCheckMembership(c, body.ownerDigest)
      if (auth instanceof Response)
        return auth

      const result = await performSync(auth.uid, body.document)
      return c.json(result.payload, result.statusCode === 'OK' ? 200 : statusForCode(result.statusCode, true))
    }
    catch (error) {
      return handleError(c, error, true)
    }
  })

  // Legacy RPC compatibility alias with RFC 9745/8594 deprecation headers.
  app.post('/cook-user-data', async (c) => {
    setLegacyHeadersOnContext(c, 'https://api.yunle.fun/v1/cook/user-data/sync')
    try {
      let body: unknown
      try {
        body = await c.req.json()
      }
      catch {
        return c.json({ ok: false, code: 'UNKNOWN_ACTION' })
      }
      const event = isRecord(body) ? body : {}
      const auth = await authenticateAndCheckMembership(c, event.ownerDigest)
      if (auth instanceof Response)
        return auth

      switch (event.action) {
        case 'capabilities':
          return c.json({ ok: true, protocolVersion: 2 })
        case 'get': {
          const stored = await options.store.getUserData(auth.uid)
          return c.json({ ok: true, document: stripMeta(stored) })
        }
        case 'set':
        case 'sync': {
          const result = await performSync(auth.uid, event.document)
          return c.json(result.payload)
        }
        default:
          return c.json({ ok: false, code: 'UNKNOWN_ACTION' })
      }
    }
    catch (error) {
      return handleError(c, error, false)
    }
  })
}

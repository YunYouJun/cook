import { createRequire } from 'node:module'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface FunctionModule {
  main: (event?: Record<string, unknown>) => Promise<Record<string, unknown>>
  _internal: {
    ACCOUNT_URL: string
    COLLECTION: string
    IDENTITY_URL: string
    LIST_LIMITS: Record<string, number>
    MAX_DOCUMENT_BYTES: number
    readDocument: (value: unknown) => Record<string, unknown> | null
    setAppForTest: (app: unknown) => void
    setFetchForTest: (fetchImpl: typeof fetch) => void
  }
}

const require = createRequire(import.meta.url)
const fn = require('../cloudfunctions/cook-user-data/index.js') as FunctionModule

function createApp(userInfo: Record<string, unknown> | (() => never), expiry = Date.now() + 86_400_000, access: { expiresAt: number }[] = []) {
  const docs = new Map<string, Record<string, unknown>>()
  const profiles = new Map<string, Record<string, unknown>>()
  const doc = vi.fn((id: string) => ({
    get: async () => ({ data: docs.has(id) ? [{ _id: id, _openid: 'x', ...docs.get(id) }] : [] }),
    set: async (data: Record<string, unknown>) => {
      docs.set(id, data)
      return { updated: 1 }
    },
  }))
  const collection = vi.fn((name: string) => {
    if (name === 'user_memberships')
      return { doc: () => ({ get: async () => ({ data: [{ expireAt: expiry, playSubscriptionAccess: access }] }) }) }
    if (name === 'user_profiles')
      return { doc: (id: string) => ({ get: async () => ({ data: profiles.get(id) }) }) }
    return { doc }
  })
  let previous = Promise.resolve()
  const runTransaction = vi.fn((run: (transaction: unknown) => Promise<unknown>) => {
    const result = previous.then(() => run({ collection }))
    previous = result.then(() => {}, () => {})
    // The deployed Node SDK 3.18.3 returns the callback value directly.
    return result
  })
  const app = {
    auth: () => ({ getUserInfo: typeof userInfo === 'function' ? userInfo : () => userInfo }),
    database: () => ({ collection, runTransaction }),
  }
  fn._internal.setAppForTest(app)
  return { collection, doc, docs, profiles, runTransaction }
}

const document = {
  version: 1,
  favorites: [{ id: 1, time: 1 }],
  favoriteRemovals: [],
  histories: [{ recipe: { name: 'A', stuff: [], tools: [] }, time: 2 }],
  historyRemovals: [],
  historyClearedAt: 0,
}

describe('cook-user-data function', () => {
  beforeEach(() => {
    vi.useRealTimers()
    fn._internal.setFetchForTest(globalThis.fetch)
  })

  it('rejects callers without a real account', async () => {
    for (const info of [{}, { uid: '' }, { uid: 'anon' }, { uid: 'u1', isAnonymous: true }]) {
      const { doc } = createApp(info)
      await expect(fn.main({ action: 'get' })).resolves.toEqual({ ok: false, code: 'LOGIN_REQUIRED' })
      expect(doc).not.toHaveBeenCalled()
    }
    createApp(() => {
      throw new Error('no context')
    })
    await expect(fn.main({ action: 'get' })).resolves.toEqual({ ok: false, code: 'LOGIN_REQUIRED' })
  })

  it('rejects a changed SDK session before any account or data lookup', async () => {
    const { collection } = createApp({ uid: 'u2' })
    await expect(fn.main({ action: 'sync', ownerDigest: '0'.repeat(64), document })).resolves.toEqual({ ok: false, code: 'SESSION_CHANGED' })
    expect(collection).not.toHaveBeenCalled()
  })

  it('always uses the caller uid as the document id', async () => {
    const { collection, doc, docs } = createApp({ uid: 'u1' })

    const result = await fn.main({ action: 'set', document, uid: 'victim', _id: 'victim' })

    expect(result).toMatchObject({ ok: true })
    expect(collection).toHaveBeenCalledWith('cook_user_data')
    expect(doc.mock.calls.map(call => call[0])).toEqual(['u1'])
    expect(docs.has('victim')).toBe(false)
    expect(docs.get('u1')).toMatchObject({ version: 1, favorites: [{ id: 1, time: 1 }] })
  })

  it('keeps server-side sync available inside verified Play access and closes it at the deadline', async () => {
    const now = Date.now()
    const expiry = now + 20_000
    const { docs } = createApp({ uid: 'u1' }, now - 1, [{ expiresAt: expiry }])
    await expect(fn.main({ action: 'sync', document })).resolves.toMatchObject({ ok: true })
    vi.spyOn(Date, 'now').mockReturnValue(expiry)
    try {
      await expect(fn.main({ action: 'get' })).resolves.toEqual({ ok: false, code: 'MEMBERSHIP_REQUIRED' })
      expect(docs.get('u1')?.favorites).toEqual(document.favorites)
    }
    finally {
      vi.restoreAllMocks()
    }
  })

  it('returns the caller document without CloudBase metadata', async () => {
    createApp({ uid: 'u1' })
    await fn.main({ action: 'set', document })

    const result = await fn.main({ action: 'get' })

    expect(result.ok).toBe(true)
    expect(result.document).toMatchObject({ version: 1, favorites: [{ id: 1, time: 1 }] })
    expect(result.document).not.toHaveProperty('_id')
    expect(result.document).not.toHaveProperty('_openid')
  })

  it('returns null for an account without a document', async () => {
    createApp({ uid: 'u2' })
    await expect(fn.main({ action: 'get' })).resolves.toEqual({ ok: true, document: null })
  })

  it('syncs a first-time library when the gateway reports missing profile, canonical membership and library documents', async () => {
    const missing = async () => {
      throw Object.assign(new Error('Document does not exist'), { code: 'DOCUMENT_NOT_FOUND' })
    }
    const { collection, docs } = createApp({ uid: 'u1' })
    const legacyMembership = vi.fn(async () => ({ data: [{ userId: 'u1', expireAt: Date.now() + 60_000 }] }))
    collection.mockImplementation((name: string) => {
      if (name === 'user_profiles')
        return { doc: () => ({ get: missing }) }
      if (name === 'user_memberships')
        return { doc: () => ({ get: missing }), where: () => ({ limit: () => ({ get: legacyMembership }) }) }
      return { doc: (id: string) => ({
        get: async () => docs.has(id) ? { data: [docs.get(id)] } : missing(),
        set: async (value: Record<string, unknown>) => {
          docs.set(id, value)
          return { updated: 1 }
        },
      }) }
    })

    await expect(fn.main({ action: 'get' })).resolves.toEqual({ ok: true, document: null })
    await expect(fn.main({ action: 'sync', document })).resolves.toMatchObject({ ok: true, document })
    await expect(fn.main({ action: 'get' })).resolves.toMatchObject({ ok: true, document })
    expect(legacyMembership).toHaveBeenCalledTimes(3)
  })

  it('rejects malformed or oversized documents', async () => {
    const { docs } = createApp({ uid: 'u1' })
    const bad = [
      null,
      { ...document, version: 2 },
      { ...document, favorites: 'x' },
      { ...document, favorites: [1] },
      { ...document, histories: Array.from({ length: fn._internal.LIST_LIMITS.histories! + 1 }, () => ({})) },
      { ...document, historyClearedAt: -1 },
      { ...document, favorites: [{ id: 1, note: 'x'.repeat(fn._internal.MAX_DOCUMENT_BYTES) }] },
    ]
    for (const input of bad)
      await expect(fn.main({ action: 'set', document: input })).resolves.toEqual({ ok: false, code: 'INVALID_DOCUMENT' })
    expect(docs.size).toBe(0)
  })

  it('drops unknown top-level fields', () => {
    expect(fn._internal.readDocument({ ...document, _id: 'victim', admin: true })).toEqual({ ...document })
  })

  it('merges stale snapshots from old and new clients instead of replacing accepted changes', async () => {
    const { docs } = createApp({ uid: 'u1' })
    const first = { ...document, favorites: [{ id: 1, time: Date.now() }] }
    const second = { ...document, favorites: [{ id: 2, time: Date.now() + 1 }] }
    await fn.main({ action: 'sync', document: first })
    await fn.main({ action: 'set', document: second })
    expect(docs.get('u1')?.favorites).toEqual([...first.favorites, ...second.favorites])
    await expect(fn.main({ action: 'capabilities' })).resolves.toEqual({ ok: true, protocolVersion: 2 })
  })

  it.each(['set', 'sync'])('returns a serializable protocol 2 document after a %s transaction commits', async (action) => {
    const { docs } = createApp({ uid: 'u1' })
    const result = await fn.main({ action, document })
    expect(result).toEqual({
      ok: true,
      protocolVersion: 2,
      document: docs.get('u1'),
      updatedAt: expect.any(Number),
    })
    expect(JSON.parse(JSON.stringify(result)).document).toMatchObject(document)
  })

  it('rejects expired membership for all legacy and new actions without touching user data', async () => {
    const { doc } = createApp({ uid: 'u1' }, Date.now() - 1)
    for (const action of ['get', 'set', 'sync', 'capabilities'])
      await expect(fn.main({ action, document, membership: { isActive: true } })).resolves.toEqual({ ok: false, code: 'MEMBERSHIP_REQUIRED' })
    expect(doc).not.toHaveBeenCalled()
  })

  it.each([
    { deletionStatus: 'pending' },
    { deletionStatus: 'finalizing' },
    { deletionStatus: 'completed' },
    { deletedAt: 1 },
    { authDeletedAt: 1 },
  ])('blocks sync with an old login when the profile is %j', async (profile) => {
    const { doc, docs, profiles } = createApp({ uid: 'u1' })
    profiles.set('u1', profile)
    for (const action of ['get', 'set', 'sync', 'capabilities'])
      await expect(fn.main({ action, document })).resolves.toEqual({ ok: false, code: 'LOGIN_REQUIRED' })
    expect(doc).not.toHaveBeenCalled()
    expect(docs.size).toBe(0)
  })

  it.each(['set', 'sync'])('rolls back %s when deletion starts after the initial access check', async (action) => {
    const { docs, profiles, runTransaction } = createApp({ uid: 'u1' })
    runTransaction.mockImplementation(async (run) => {
      let staged: Record<string, unknown> | undefined
      const result = await run({
        collection: (name: string) => {
          expect(name).toBe('cook_user_data')
          return {
            doc: (id: string) => {
              expect(id).toBe('u1')
              return {
                get: async () => ({ data: [] }),
                set: async (value: Record<string, unknown>) => {
                  staged = value
                  profiles.set(id, { deletionStatus: 'pending' })
                },
              }
            },
          }
        },
      })
      if (staged)
        docs.set('u1', staged)
      return result
    })

    await expect(fn.main({ action, document })).resolves.toEqual({ ok: false, code: 'LOGIN_REQUIRED' })
    expect(profiles.get('u1')).toEqual({ deletionStatus: 'pending' })
    expect(docs.has('u1')).toBe(false)
  })

  it('allows an active member to resume sync after cancelling deletion', async () => {
    const { docs, profiles } = createApp({ uid: 'u1' })
    docs.set('u1', document)
    profiles.set('u1', { deletionStatus: null, deletionScheduledAt: null })
    await expect(fn.main({ action: 'get' })).resolves.toEqual({ ok: true, document })
  })

  it('does not overwrite an unsupported existing version', async () => {
    const { docs } = createApp({ uid: 'u1' })
    docs.set('u1', { version: 99, favorites: [{ id: 7, time: 1 }] })
    await expect(fn.main({ action: 'sync', document })).resolves.toEqual({ ok: false, code: 'INVALID_REMOTE' })
    expect(docs.get('u1')?.version).toBe(99)
  })

  it('serializes concurrent snapshots and does not resurrect a cancelled favorite', async () => {
    const { docs, runTransaction } = createApp({ uid: 'u1' })
    const now = Date.now()
    await Promise.all([
      fn.main({ action: 'sync', document: { ...document, favorites: [{ id: 1, time: now }] } }),
      fn.main({ action: 'set', document: { ...document, favorites: [{ id: 2, time: now + 1 }] } }),
    ])
    expect(runTransaction).toHaveBeenCalledTimes(2)
    expect(docs.get('u1')?.favorites).toEqual([{ id: 1, time: now }, { id: 2, time: now + 1 }])
    await fn.main({ action: 'sync', document: { ...document, favorites: [], favoriteRemovals: [{ id: 1, time: now + 2 }] } })
    await fn.main({ action: 'set', document: { ...document, favorites: [{ id: 1, time: now }] } })
    expect(docs.get('u1')?.favorites).toEqual([{ id: 2, time: now + 1 }])
  })

  it('rejects unknown actions and hides internal errors', async () => {
    createApp({ uid: 'u1' })
    await expect(fn.main({ action: 'drop' })).resolves.toEqual({ ok: false, code: 'UNKNOWN_ACTION' })

    fn._internal.setAppForTest({
      auth: () => ({ getUserInfo: () => ({ uid: 'u1' }) }),
      database: () => {
        throw new Error('db down')
      },
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(fn.main({ action: 'get' })).resolves.toEqual({ ok: false, code: 'INTERNAL_ERROR' })
    error.mockRestore()
  })

  it('validates record.expireAt bounds and handles wrapped transaction deletion errors', async () => {
    const future = Date.now() + 60_000
    createApp({ uid: 'u1' }, 253402300799001)
    await expect(fn.main({ action: 'capabilities' })).resolves.toEqual({ ok: false, code: 'MEMBERSHIP_REQUIRED' })

    createApp({ uid: 'u1' }, 1.5)
    await expect(fn.main({ action: 'capabilities' })).resolves.toEqual({ ok: false, code: 'MEMBERSHIP_REQUIRED' })

    createApp({ uid: 'u1' }, 253402300799001, [{ expiresAt: future }])
    await expect(fn.main({ action: 'capabilities' })).resolves.toEqual({ ok: true, protocolVersion: 2 })

    const { profiles, runTransaction } = createApp({ uid: 'u1' }, future)
    runTransaction.mockImplementationOnce(async (work) => {
      try {
        return await work({
          collection: () => ({
            doc: () => ({
              async get() { return { data: [] } },
              async set() { profiles.set('u1', { deletionStatus: 'pending' }) },
            }),
          }),
        })
      }
      catch (err) {
        throw new Error(`wrapped: ${err instanceof Error ? err.message : String(err)}`)
      }
    })
    await expect(fn.main({ action: 'sync', document })).resolves.toEqual({ ok: false, code: 'LOGIN_REQUIRED' })
  })

  it('verifies OIDC bearer tokens against auth.yunle.fun and api.yunle.fun without CloudBase caller auth', async () => {
    const { docs } = createApp(() => {
      throw new Error('cloudbase auth must not be required for OIDC callers')
    })
    const requests: { url: string, authorization: string | null }[] = []
    fn._internal.setFetchForTest((async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url)
      const headers = new Headers(init?.headers)
      requests.push({ url: target, authorization: headers.get('Authorization') })
      if (target === fn._internal.IDENTITY_URL)
        return Response.json({ sub: 'oidc-user-1', status: 'ACTIVE', is_anonymous: false })
      if (target === fn._internal.ACCOUNT_URL)
        return Response.json({ membership: { isActive: true, expireAt: Date.now() + 60_000 } })
      throw new Error(`Unexpected URL ${target}`)
    }) as typeof fetch)

    const result = await fn.main({
      action: 'sync',
      headers: { authorization: 'Bearer oidc-access-token' },
      document,
    })

    expect(result).toMatchObject({ ok: true, protocolVersion: 2 })
    expect(docs.get('oidc-user-1')?.favorites).toEqual(document.favorites)
    expect(requests).toEqual([
      { url: fn._internal.IDENTITY_URL, authorization: 'Bearer oidc-access-token' },
      { url: fn._internal.ACCOUNT_URL, authorization: 'Bearer oidc-access-token' },
    ])

    fn._internal.setFetchForTest((async (url: string | URL | Request) => {
      if (String(url) === fn._internal.IDENTITY_URL)
        return Response.json({ error: 'invalid_token' }, { status: 401 })
      throw new Error(`Unexpected URL ${String(url)}`)
    }) as typeof fetch)

    await expect(fn.main({
      action: 'get',
      headers: { Authorization: 'Bearer expired-token' },
    })).resolves.toEqual({ ok: false, code: 'LOGIN_REQUIRED' })

    await expect(fn.main({
      action: 'get',
      headers: { Authorization: 'Basic dXNlcjpwYXNz' },
    })).resolves.toEqual({ ok: false, code: 'LOGIN_REQUIRED' })
  })

  it('falls back to CloudBase caller auth when bearer token is rejected during transition unless disabled', async () => {
    const { docs } = createApp({ uid: 'legacy-bearer-user' })
    fn._internal.setFetchForTest((async (url: string | URL | Request) => {
      if (String(url) === fn._internal.IDENTITY_URL)
        return Response.json({ error: 'invalid_token' }, { status: 401 })
      throw new Error(`Unexpected URL ${String(url)}`)
    }) as typeof fetch)

    const allowed = await fn.main({
      action: 'sync',
      headers: { Authorization: 'Bearer legacy-cloudbase-token' },
      document,
    })
    expect(allowed).toMatchObject({ ok: true, protocolVersion: 2 })
    expect(docs.get('legacy-bearer-user')?.favorites).toEqual(document.favorites)

    const prev = process.env.COOK_ALLOW_LEGACY_CLOUDBASE_AUTH
    process.env.COOK_ALLOW_LEGACY_CLOUDBASE_AUTH = 'false'
    try {
      await expect(fn.main({
        action: 'get',
        headers: { Authorization: 'Bearer legacy-cloudbase-token' },
      })).resolves.toEqual({ ok: false, code: 'LOGIN_REQUIRED' })
      await expect(fn.main({
        action: 'get',
      })).resolves.toEqual({ ok: false, code: 'LOGIN_REQUIRED' })
    }
    finally {
      if (prev === undefined)
        delete process.env.COOK_ALLOW_LEGACY_CLOUDBASE_AUTH
      else
        process.env.COOK_ALLOW_LEGACY_CLOUDBASE_AUTH = prev
    }
  })

  it('fails closed with retryable errors when account/me returns 403, malformed 200 JSON, or when userinfo stream aborts mid-read', async () => {
    const { docs } = createApp({ uid: 'oidc-user-2' })
    docs.set('oidc-user-2', { _id: 'oidc-user-2', membership: { expireAt: Date.now() + 60_000 } })

    fn._internal.setFetchForTest((async (url: string | URL | Request) => {
      const target = String(url)
      if (target === fn._internal.IDENTITY_URL)
        return Response.json({ sub: 'oidc-user-2', status: 'ACTIVE', is_anonymous: false })
      if (target === fn._internal.ACCOUNT_URL)
        return Response.json({ error: 'account_suspended' }, { status: 403 })
      throw new Error(`Unexpected URL ${target}`)
    }) as typeof fetch)

    await expect(fn.main({
      action: 'sync',
      headers: { Authorization: 'Bearer oidc-denied-token' },
      document,
    })).resolves.toEqual({ ok: false, code: 'LOGIN_REQUIRED' })

    fn._internal.setFetchForTest((async (url: string | URL | Request) => {
      const target = String(url)
      if (target === fn._internal.IDENTITY_URL)
        return Response.json({ sub: 'oidc-user-2', status: 'ACTIVE', is_anonymous: false })
      if (target === fn._internal.ACCOUNT_URL)
        return Response.json({ code: 'login_required' })
      throw new Error(`Unexpected URL ${target}`)
    }) as typeof fetch)

    await expect(fn.main({
      action: 'get',
      headers: { Authorization: 'Bearer oidc-envelope-login-required' },
    })).resolves.toEqual({ ok: false, code: 'LOGIN_REQUIRED' })

    fn._internal.setFetchForTest((async (url: string | URL | Request) => {
      const target = String(url)
      if (target === fn._internal.IDENTITY_URL)
        return Response.json({ sub: 'oidc-user-2', status: 'ACTIVE', is_anonymous: false })
      if (target === fn._internal.ACCOUNT_URL)
        return Response.json({ unexpected: true })
      throw new Error(`Unexpected URL ${target}`)
    }) as typeof fetch)

    await expect(fn.main({
      action: 'get',
      headers: { Authorization: 'Bearer oidc-malformed-account' },
    })).resolves.toEqual({ ok: false, code: 'INTERNAL_ERROR' })

    fn._internal.setFetchForTest((async () => {
      const brokenBody = new ReadableStream({
        start(controller) {
          controller.error(new TypeError('network stream interrupted'))
        },
      })
      return new Response(brokenBody, { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch)

    await expect(fn.main({
      action: 'get',
      headers: { Authorization: 'Bearer oidc-stream-drop' },
    })).resolves.toEqual({ ok: false, code: 'INTERNAL_ERROR' })
  })
})

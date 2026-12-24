import { Buffer } from 'node:buffer'
import { createHash, createHmac } from 'node:crypto'
import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'
import {
  CANONICAL_COOK_ROUTES,
  createCookServerApp,
  validateCanonicalRoutePath,
} from '../index.js'
import { createMemoryCookStore } from '../storage/memory.js'

const require = createRequire(import.meta.url)
const guidanceSources = require('../../../../cloudfunctions/cook-ai-guidance/sources.json')
const intentContract = require('../../../../cloudfunctions/cook-ai-intent/contract.json')

const SAMPLE_JPEG_BASE64 = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0xFF, 0xD9]).toString('base64')
const QUOTA_SALT = '0123456789abcdef0123456789abcdef'

function ownerDigest(uid: string): string {
  return createHash('sha256').update(uid).digest('hex')
}

function makeAuthFetch(options: {
  uid?: string
  membership?: Record<string, unknown>
  accountStatus?: number
  accountBody?: unknown
} = {}): typeof fetch {
  const uid = options.uid ?? 'user-cook-1'
  return (async (input: string | URL | Request) => {
    const url = String(input)
    if (url === 'https://auth.yunle.fun/api/auth/oauth2/userinfo')
      return Response.json({ sub: uid, status: 'ACTIVE', is_anonymous: false })
    if (url === 'https://api.yunle.fun/v1/account/me') {
      if (options.accountBody !== undefined)
        return Response.json(options.accountBody, { status: options.accountStatus ?? 200 })
      return Response.json(
        { membership: options.membership ?? { isActive: true, expireAt: Date.now() + 60_000 } },
        { status: options.accountStatus ?? 200 },
      )
    }
    throw new Error(`Unexpected upstream URL: ${url}`)
  }) as typeof fetch
}

describe('cook-server canonical routes & implementation', () => {
  it('validates every canonical route against api.yunle.fun routing rules', () => {
    for (const route of CANONICAL_COOK_ROUTES)
      expect(validateCanonicalRoutePath(route)).toEqual({ ok: true })
  })

  it('exposes /healthz, /readyz, /v1/cook/health, and strict CORS headers', async () => {
    const store = createMemoryCookStore()
    const app = createCookServerApp({ store })

    expect((await app.request('/healthz')).status).toBe(200)
    expect((await app.request('/readyz')).status).toBe(200)
    const cookHealthRes = await app.request('/v1/cook/health')
    expect(cookHealthRes.status).toBe(200)
    expect(await cookHealthRes.json()).toEqual({ ok: true, service: 'cook-api' })

    const preflight = await app.request('/v1/cook/user-data', {
      method: 'OPTIONS',
      headers: {
        'Origin': 'https://cook.yunle.fun',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'Authorization, X-Cook-Owner-Digest',
      },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://cook.yunle.fun')
    expect(preflight.headers.get('access-control-expose-headers')).toContain('Deprecation')

    const localPreflight = await app.request('/v1/cook/user-data', {
      method: 'OPTIONS',
      headers: {
        'Origin': 'http://localhost:3333',
        'Access-Control-Request-Method': 'GET',
      },
    })
    expect(localPreflight.headers.get('access-control-allow-origin')).toBe('http://localhost:3333')

    const deniedPreflight = await app.request('/v1/cook/user-data', {
      method: 'OPTIONS',
      headers: {
        'Origin': 'https://evil.example',
        'Access-Control-Request-Method': 'GET',
      },
    })
    expect(deniedPreflight.headers.get('access-control-allow-origin')).toBeNull()

    const unhealthyApp = createCookServerApp({
      store: {
        ...store,
        async ping() {
          throw new Error('pg down')
        },
      },
    })
    expect((await unhealthyApp.request('/readyz')).status).toBe(503)
  })

  it('serves REST user-data sync and legacy /cook-user-data with RFC 9745/8594 deprecation headers', async () => {
    const uid = 'user-sync-1'
    const digest = ownerDigest(uid)
    const app = createCookServerApp({
      authDeps: { fetchImpl: makeAuthFetch({ uid }) },
    })

    const capsRes = await app.request('/v1/cook/user-data/capabilities', {
      method: 'GET',
      headers: {
        'Authorization': 'Bearer tok-1',
        'X-Cook-Owner-Digest': digest,
      },
    })
    expect(capsRes.status).toBe(200)
    expect(await capsRes.json()).toEqual({ ok: true, protocolVersion: 2 })

    const emptyGetRes = await app.request('/v1/cook/user-data', {
      method: 'GET',
      headers: {
        'Authorization': 'Bearer tok-1',
        'X-Cook-Owner-Digest': digest,
      },
    })
    expect(emptyGetRes.status).toBe(200)
    expect(await emptyGetRes.json()).toEqual({ ok: true, protocolVersion: 2, document: null })

    const syncRes = await app.request('/v1/cook/user-data/sync', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer tok-1',
        'X-Cook-Owner-Digest': digest,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        document: {
          version: 1,
          favorites: [{ id: 42, time: 1000 }],
          favoriteRemovals: [],
          histories: [],
          historyRemovals: [],
          historyClearedAt: 0,
        },
      }),
    })
    expect(syncRes.status).toBe(200)
    const syncBody = await syncRes.json()
    expect(syncBody).toMatchObject({
      ok: true,
      protocolVersion: 2,
      document: { favorites: [{ id: 42, time: 1000 }] },
    })

    const mismatchRes = await app.request('/v1/cook/user-data', {
      method: 'GET',
      headers: {
        'Authorization': 'Bearer tok-1',
        'X-Cook-Owner-Digest': '0'.repeat(64),
      },
    })
    expect(mismatchRes.status).toBe(409)
    expect(await mismatchRes.json()).toEqual({ ok: false, code: 'SESSION_CHANGED' })

    // Legacy compatibility route returns exact envelope + deprecation headers
    const legacyRes = await app.request('/cook-user-data', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer tok-1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'get', ownerDigest: digest }),
    })
    expect(legacyRes.status).toBe(200)
    expect(legacyRes.headers.get('deprecation')).toMatch(/^@\d+$/)
    expect(legacyRes.headers.get('sunset')).toContain('GMT')
    expect(legacyRes.headers.get('link')).toContain('rel="successor-version"')
    expect(await legacyRes.json()).toMatchObject({
      ok: true,
      document: { favorites: [{ id: 42, time: 1000 }] },
    })
  })

  it('fails closed on account denials and retries on malformed 200 account responses', async () => {
    const uid = 'user-deny-1'
    const digest = ownerDigest(uid)

    const envelopeLoginRequired = createCookServerApp({
      authDeps: { fetchImpl: makeAuthFetch({ uid, accountBody: { code: 'login_required' } }) },
    })
    const envelopeRes = await envelopeLoginRequired.request('/v1/cook/user-data', {
      headers: { 'Authorization': 'Bearer tok', 'X-Cook-Owner-Digest': digest },
    })
    expect(envelopeRes.status).toBe(401)
    expect(await envelopeRes.json()).toEqual({ ok: false, code: 'LOGIN_REQUIRED' })

    const denied403 = createCookServerApp({
      authDeps: { fetchImpl: makeAuthFetch({ uid, accountStatus: 403, accountBody: { error: 'suspended' } }) },
    })
    expect((await denied403.request('/v1/cook/user-data', {
      headers: { 'Authorization': 'Bearer tok', 'X-Cook-Owner-Digest': digest },
    })).status).toBe(401)

    const malformed200 = createCookServerApp({
      authDeps: { fetchImpl: makeAuthFetch({ uid, accountBody: { unexpected: true } }) },
    })
    const malformedRes = await malformed200.request('/v1/cook/user-data', {
      headers: { 'Authorization': 'Bearer tok', 'X-Cook-Owner-Digest': digest },
    })
    expect(malformedRes.status).toBe(500)
    expect(await malformedRes.json()).toEqual({ ok: false, code: 'INTERNAL_ERROR' })
  })

  it('handles production & test feedback routes, export auth, and legacy aliases', async () => {
    const submitAppFeedback = vi.fn(async () => ({
      ok: true,
      receipt: { id: 'sup_1', productId: 'cook', status: 'received', createdAt: '2026-12-07T00:00:00.000Z' },
    }))
    const app = createCookServerApp({
      env: { COOK_FEEDBACK_EXPORT_TOKEN: 'export-secret-token' },
      submitAppFeedback,
    })

    const reportRes = await app.request('/v1/cook/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Origin': 'https://cook.yunle.fun' },
      body: JSON.stringify({
        action: 'report',
        platform: 'web',
        deviceId: 'device-1234567890abcdef',
        recipeId: 101,
        recipeName: '番茄炒蛋',
        kind: 'info',
        note: '少放糖更好',
      }),
    })
    expect(reportRes.status).toBe(200)

    const supportRes = await app.request('/v1/cook/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'feedback',
        platform: 'ios',
        deviceId: 'device-1234567890abcdef',
        category: 'idea',
        note: '想要收藏分组',
      }),
    })
    expect(supportRes.status).toBe(200)
    expect(submitAppFeedback).toHaveBeenCalledOnce()

    const testQueueRes = await app.request('/v1/cook/feedback/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'feedback',
        environment: 'test',
        platform: 'android',
        deviceId: 'device-1234567890abcdef',
        category: 'bug',
        note: 'debug feedback isolated',
      }),
    })
    expect(testQueueRes.status).toBe(200)
    expect(submitAppFeedback).toHaveBeenCalledOnce()

    const unauthExport = await app.request('/v1/cook/feedback')
    expect(unauthExport.status).toBe(401)

    const prodExport = await app.request('/v1/cook/feedback', {
      headers: { 'x-cook-token': 'export-secret-token' },
    })
    expect(prodExport.status).toBe(200)
    const prodData = await prodExport.json()
    expect(prodData.feedback).toHaveLength(1)
    expect(prodData.appFeedback).toHaveLength(0)

    const legacyExport = await app.request('/cook-feedback-test', {
      headers: { Authorization: 'Bearer export-secret-token' },
    })
    expect(legacyExport.status).toBe(200)
    expect(legacyExport.headers.get('link')).toContain('/v1/cook/feedback/test')
    expect((await legacyExport.json()).appFeedback).toHaveLength(1)
  })

  it('serves REST AI intent, guidance, and fridge-vision endpoints plus legacy aliases', async () => {
    const uid = 'user-ai-1'
    const firstRecipeId = Object.keys(guidanceSources.recipes)[0]!
    const recipe = guidanceSources.recipes[firstRecipeId]
    const firstStep = recipe.steps[0]

    const app = createCookServerApp({
      authDeps: { fetchImpl: makeAuthFetch({ uid }) },
      ai: {
        intentConfig: {
          enabled: true,
          provider: 'deepseek',
          model: 'deepseek-flash',
          apiKey: 'test-key',
          quotaSalt: QUOTA_SALT,
          userDailyLimit: 5,
          userMinuteLimit: 5,
          dailyRequestBudget: 50,
        },
        guidanceConfig: {
          enabled: true,
          provider: 'deepseek',
          model: 'deepseek-flash',
          apiKey: 'test-key',
          quotaSalt: QUOTA_SALT,
          userDailyLimit: 5,
          userMinuteLimit: 5,
          dailyRequestBudget: 50,
        },
        visionConfig: {
          enabled: true,
          provider: 'deepseek',
          apiKey: 'test-key',
          quotaSalt: QUOTA_SALT,
          userDailyLimit: 1,
          dailyRequestBudget: 50,
        },
        completeIntent: async () => ({
          schemaVersion: intentContract.schemaVersion,
          policyVersion: intentContract.policyVersion,
          dataVersion: intentContract.dataVersion,
          source: 'deepseek',
          query: {
            stuff: [intentContract.stuff[0]],
            unknown: [],
            avoid: [],
            tool: null,
            noSpicy: false,
            difficulty: [],
            methodGroups: [],
          },
          goal: null,
          unresolved: [],
        }),
        completeGuidance: async () => ({
          status: 'answer',
          answer: '保持中火翻炒即可。',
          sourceIDs: [`step:${firstStep.id}`],
        }),
        recognizeVision: async () => ['番茄', '鸡蛋'],
      },
    })

    // AI Intent
    const intentCaps = await app.request('/v1/cook/ai/intent/capabilities', {
      headers: { Authorization: 'Bearer tok-ai' },
    })
    expect(intentCaps.status).toBe(200)
    expect(await intentCaps.json()).toMatchObject({ ok: true, serviceVersion: 1, enabled: true })

    const spoofedAction = await app.request('/v1/cook/ai/intent', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer tok-ai', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'capabilities',
        schemaVersion: intentContract.schemaVersion,
        policyVersion: intentContract.policyVersion,
        dataVersion: intentContract.dataVersion,
        text: '想吃点清淡的',
      }),
    })
    expect(spoofedAction.status).toBe(400)

    const intentRes = await app.request('/v1/cook/ai/intent', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer tok-ai', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schemaVersion: intentContract.schemaVersion,
        policyVersion: intentContract.policyVersion,
        dataVersion: intentContract.dataVersion,
        text: '想吃点清淡的',
      }),
    })
    expect(intentRes.status).toBe(200)
    expect(await intentRes.json()).toMatchObject({ ok: true, intent: { query: { stuff: [intentContract.stuff[0]] } } })

    const legacyIntentRes = await app.request('/cook-ai-intent', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer tok-ai', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'capabilities' }),
    })
    expect(legacyIntentRes.status).toBe(200)
    expect(legacyIntentRes.headers.get('link')).toContain('/v1/cook/ai/intent')

    // AI Guidance
    const guidanceCaps = await app.request('/v1/cook/ai/guidance/capabilities', {
      headers: { Authorization: 'Bearer tok-ai' },
    })
    expect(guidanceCaps.status).toBe(200)

    const guidanceRes = await app.request('/v1/cook/ai/guidance', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer tok-ai', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schemaVersion: guidanceSources.schemaVersion,
        policyVersion: guidanceSources.policyVersion,
        dataVersion: guidanceSources.dataVersion,
        sourceFingerprint: recipe.sourceFingerprint,
        recipeID: Number(firstRecipeId),
        stepID: firstStep.id,
        servings: 2,
        kind: 'explain',
        requestID: 'req-1234',
        contextRevision: '1',
      }),
    })
    expect(guidanceRes.status).toBe(200)
    expect(await guidanceRes.json()).toMatchObject({
      ok: true,
      guidance: { answer: '保持中火翻炒即可。', sourceIDs: [`step:${firstStep.id}`] },
    })

    // Fridge Vision & quota enforcement
    const visionCaps = await app.request('/v1/cook/ai/fridge-vision/capabilities', {
      headers: { Authorization: 'Bearer tok-ai' },
    })
    expect(visionCaps.status).toBe(200)
    expect(await visionCaps.json()).toEqual({ ok: true, schemaVersion: 1, provider: 'deepseek', member: true })

    const visionRes = await app.request('/v1/cook/ai/fridge-vision', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer tok-ai', 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'deepseek', image: SAMPLE_JPEG_BASE64, schemaVersion: 1, consentVersion: 1 }),
    })
    expect(visionRes.status).toBe(200)
    expect(await visionRes.json()).toEqual({ ok: true, schemaVersion: 1, ingredients: ['番茄', '鸡蛋'] })

    const rateLimitedVision = await app.request('/cook-fridge-vision', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer tok-ai', 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'deepseek', image: SAMPLE_JPEG_BASE64, schemaVersion: 1, consentVersion: 1 }),
    })
    expect(rateLimitedVision.status).toBe(429)
    expect(rateLimitedVision.headers.get('link')).toContain('/v1/cook/ai/fridge-vision')
  })

  it('supports internal deletion checks and legacy bridge calls against internal account API', async () => {
    const uid = 'user-internal-1'
    const digest = ownerDigest(uid)
    let accessPayload: Record<string, unknown> = { state: 'active', restricted: false }

    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url === 'https://auth.internal.test/userinfo')
        return Response.json({ sub: uid, status: 'ACTIVE', is_anonymous: false })
      if (url === 'http://account.internal.test/v1/account/me')
        return Response.json({ membership: { isActive: true, expireAt: Date.now() + 60_000 } })
      if (url === `http://account.internal.test/v1/admin/accounts/${uid}/access`) {
        expect(init?.headers).toMatchObject({ Authorization: 'Bearer internal-secret-token' })
        return Response.json(accessPayload)
      }
      if (url === `http://account.internal.test/v1/admin/accounts/${uid}`) {
        expect(init?.headers).toMatchObject({ Authorization: 'Bearer internal-secret-token' })
        return Response.json({ membership: { isActive: true, expireAt: Date.now() + 60_000 } })
      }
      throw new Error(`Unexpected upstream URL: ${url}`)
    }) as unknown as typeof fetch

    const app = createCookServerApp({
      env: {
        COOK_AUTH_USERINFO_URL: 'https://auth.internal.test/userinfo',
        COOK_FINANCE_ACCOUNT_API_URL: 'http://account.internal.test',
        ACCOUNT_API_INTERNAL_TOKEN: 'internal-secret-token',
        COOK_BRIDGE_TOKEN: 'bridge-secret-token',
      },
      authDeps: { fetchImpl },
    })

    const bridgeRes = await app.request('/cook-user-data', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Cook-Bridge-Token': 'bridge-secret-token',
        'X-Cook-Caller-Uid': uid,
      },
      body: JSON.stringify({ action: 'capabilities', ownerDigest: digest }),
    })
    expect(bridgeRes.status).toBe(200)
    expect(await bridgeRes.json()).toEqual({ ok: true, protocolVersion: 2 })

    accessPayload = { state: 'deletion_pending', restricted: true }
    const blockedRes = await app.request('/v1/cook/user-data', {
      headers: { 'Authorization': 'Bearer oidc-tok', 'X-Cook-Owner-Digest': digest },
    })
    expect(blockedRes.status).toBe(401)
    expect(await blockedRes.json()).toEqual({ ok: false, code: 'LOGIN_REQUIRED' })
  })

  it('logs 401 AI auth failures as structured warn JSON and 5xx upstream failures as structured error JSON', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const app = createCookServerApp({
        env: {
          COOK_AI_ENABLED: 'true',
          COOK_AI_QUOTA_SALT: QUOTA_SALT,
        },
        intentConfig: {
          enabled: true,
          provider: 'deepseek',
          model: 'deepseek-flash',
          apiKey: 'test-key',
          quotaSalt: QUOTA_SALT,
          userDailyLimit: 5,
          userMinuteLimit: 5,
          dailyRequestBudget: 50,
        },
        authDeps: {
          fetchImpl: (async () => new Response('upstream down', { status: 503 })) as unknown as typeof fetch,
        },
      })

      const validBody = JSON.stringify({
        schemaVersion: intentContract.schemaVersion,
        policyVersion: intentContract.policyVersion,
        dataVersion: intentContract.dataVersion,
        text: '想吃点清淡的',
      })

      const unauthRes = await app.request('/v1/cook/ai/intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: validBody,
      })
      expect(unauthRes.status).toBe(401)
      expect(errorSpy).not.toHaveBeenCalled()
      expect(warnSpy).toHaveBeenCalledTimes(1)
      expect(JSON.parse(String(warnSpy.mock.calls[0]?.[0]))).toMatchObject({
        level: 'warn',
        event: 'cook_ai_intent.failure',
        code: 'LOGIN_REQUIRED',
      })

      const upstreamRes = await app.request('/v1/cook/ai/intent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer upstream-check-token',
        },
        body: validBody,
      })
      expect(upstreamRes.status).toBe(503)
      expect(errorSpy).toHaveBeenCalledTimes(1)
      expect(JSON.parse(String(errorSpy.mock.calls[0]?.[0]))).toMatchObject({
        level: 'error',
        event: 'cook_ai_intent.failure',
        code: 'SERVICE_UNAVAILABLE',
      })
    }
    finally {
      warnSpy.mockRestore()
      errorSpy.mockRestore()
    }
  })
})

it.each([400, 401, 403])('never forwards a rejected OIDC token to another provider (%i)', async (status) => {
  const fetchImpl = vi.fn(async () => new Response(null, { status }))
  const app = createCookServerApp({
    env: { COOK_ALLOW_LEGACY_CLOUDBASE_AUTH: 'true' },
    authDeps: { fetchImpl },
  })
  const response = await app.request('/v1/cook/user-data/capabilities', {
    headers: { Authorization: 'Bearer rejected-oidc-token' },
  })
  expect(response.status).toBe(401)
  expect(fetchImpl).toHaveBeenCalledTimes(1)
  expect(fetchImpl).toHaveBeenCalledWith('https://auth.yunle.fun/api/auth/oauth2/userinfo', expect.anything())
})

describe('cook-server unified ai-runtime convergence', () => {
  it('routes intent, guidance, and fridge-vision through signed /internal/v1/ai/generate without direct DeepSeek keys', async () => {
    const signingSecret = 'k'.repeat(64)
    const calls: Array<{ appId: string, capability: string, uid: string }> = []
    const authAndGatewayFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url === 'https://auth.yunle.fun/api/auth/oauth2/userinfo')
        return Response.json({ sub: 'user-cook-gw', status: 'ACTIVE', is_anonymous: false })
      if (url === 'https://api.yunle.fun/v1/account/me')
        return Response.json({ membership: { isActive: true, expireAt: Date.now() + 60_000 } })
      if (url === 'http://yunlefun-ai-runtime:3000/internal/v1/ai/generate') {
        const rawBody = String(init?.body ?? '')
        const sig = new Headers(init?.headers).get('x-ai-signature')
        const expected = createHmac('sha256', signingSecret).update(`POST\n/internal/v1/ai/generate\n${rawBody}`).digest('hex')
        expect(sig).toBe(expected)
        const parsed = JSON.parse(rawBody) as { appId: string, capability: string, uid: string }
        calls.push({ appId: parsed.appId, capability: parsed.capability, uid: parsed.uid })
        if (parsed.capability === 'json-vision')
          return Response.json({ operationId: 'op_v', chargedMicroPoints: 0, result: { json: { ingredients: ['鸡蛋', '番茄'] } } })
        return Response.json({
          operationId: 'op_i',
          chargedMicroPoints: 0,
          result: {
            json: {
              schemaVersion: intentContract.schemaVersion,
              policyVersion: intentContract.policyVersion,
              dataVersion: intentContract.dataVersion,
              source: 'deepseek',
              query: { stuff: [], unknown: [], avoid: [], tool: null, noSpicy: false, difficulty: [], methodGroups: [] },
              goal: null,
              unresolved: [],
            },
          },
        })
      }
      throw new Error(`Unexpected URL: ${url}`)
    }) as unknown as typeof fetch

    const app = createCookServerApp({
      store: createMemoryCookStore(),
      env: {
        COOK_AI_ENABLED: 'true',
        COOK_AI_GUIDANCE_ENABLED: 'true',
        COOK_AI_QUOTA_SALT: QUOTA_SALT,
        COOK_AI_USER_DAILY_LIMIT: '20',
        COOK_AI_USER_MINUTE_LIMIT: '10',
        COOK_AI_DAILY_REQUEST_BUDGET: '200',
        COOK_FRIDGE_VISION_ENABLED: 'true',
        COOK_FRIDGE_VISION_PROVIDER: 'deepseek',
        COOK_FRIDGE_VISION_QUOTA_SALT: QUOTA_SALT,
        COOK_AI_RUNTIME_ORIGIN: 'http://yunlefun-ai-runtime:3000',
        COOK_AI_SIGNING_SECRET: signingSecret,
        YUNLEFUN_AI_DEFAULT_PROVIDER: 'deepseek',
      },
      authDeps: { fetchImpl: authAndGatewayFetch },
    })

    // Discovery stays compatible with existing iOS/Android clients
    const capRes = await app.request('/v1/cook/ai/fridge-vision/capabilities')
    expect(capRes.status).toBe(200)
    expect(await capRes.json()).toEqual({ ok: true, schemaVersion: 1, provider: 'deepseek' })

    const intentRes = await app.request('/v1/cook/ai/intent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer tok' },
      body: JSON.stringify({
        schemaVersion: intentContract.schemaVersion,
        policyVersion: intentContract.policyVersion,
        dataVersion: intentContract.dataVersion,
        text: '想吃点清淡的',
      }),
    })
    expect(intentRes.status).toBe(200)
    expect(await intentRes.json()).toMatchObject({ ok: true, intent: { source: 'deepseek' } })

    const visionRes = await app.request('/v1/cook/ai/fridge-vision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer tok' },
      body: JSON.stringify({
        schemaVersion: 1,
        consentVersion: 1,
        provider: 'deepseek',
        image: SAMPLE_JPEG_BASE64,
      }),
    })
    expect(visionRes.status).toBe(200)
    expect(await visionRes.json()).toEqual({ ok: true, schemaVersion: 1, ingredients: ['鸡蛋', '番茄'] })

    expect(calls).toEqual([
      { appId: 'cook', capability: 'json-text', uid: 'user-cook-gw' },
      { appId: 'cook', capability: 'json-vision', uid: 'user-cook-gw' },
    ])
  })

  it('disables managed endpoints when COOK_AI_SIGNING_SECRET conflicts with direct DeepSeek keys', async () => {
    const app = createCookServerApp({
      store: createMemoryCookStore(),
      env: {
        COOK_AI_ENABLED: 'true',
        COOK_AI_GUIDANCE_ENABLED: 'true',
        COOK_AI_QUOTA_SALT: QUOTA_SALT,
        COOK_AI_USER_DAILY_LIMIT: '20',
        COOK_AI_USER_MINUTE_LIMIT: '10',
        COOK_AI_DAILY_REQUEST_BUDGET: '200',
        COOK_FRIDGE_VISION_ENABLED: 'true',
        COOK_FRIDGE_VISION_PROVIDER: 'deepseek',
        COOK_FRIDGE_VISION_QUOTA_SALT: QUOTA_SALT,
        COOK_AI_SIGNING_SECRET: 's'.repeat(64),
        COOK_AI_DEEPSEEK_API_KEY: 'sk-conflict',
        COOK_FRIDGE_VISION_DEEPSEEK_API_KEY: 'sk-conflict-vision',
        YUNLEFUN_AI_DEFAULT_PROVIDER: 'deepseek',
      },
      authDeps: { fetchImpl: makeAuthFetch() },
    })

    const intentCap = await app.request('/v1/cook/ai/intent/capabilities', {
      headers: { Authorization: 'Bearer tok' },
    })
    expect(intentCap.status).toBe(200)
    expect(await intentCap.json()).toMatchObject({ ok: true, enabled: false })

    const visionCap = await app.request('/v1/cook/ai/fridge-vision/capabilities')
    expect(visionCap.status).toBe(503)
  })
})

describe('cook-server Streamable HTTP MCP (/v1/cook/mcp)', () => {
  it('supports initialize, notifications, tools/list, tools/call, and rejects invalid requests', async () => {
    const app = createCookServerApp({
      store: createMemoryCookStore(),
    })

    const getRes = await app.request('/v1/cook/mcp', { method: 'GET' })
    expect(getRes.status).toBe(405)
    expect(getRes.headers.get('allow')).toBe('POST')

    const badJsonRes = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    })
    expect(badJsonRes.status).toBe(400)
    expect(await badJsonRes.json()).toMatchObject({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700 },
    })

    const batchRes = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }]),
    })
    expect(batchRes.status).toBe(400)
    expect(await batchRes.json()).toMatchObject({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600 },
    })

    const initRes = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26' },
      }),
    })
    expect(initRes.status).toBe(200)
    expect(await initRes.json()).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: {
        protocolVersion: '2025-03-26',
        serverInfo: { name: '@yunyoujun/cook' },
      },
    })

    const notifyRes = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      }),
    })
    expect(notifyRes.status).toBe(202)

    const listRes = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
      }),
    })
    expect(listRes.status).toBe(200)
    const listBody = await listRes.json() as {
      result: { tools: Array<{ name: string, annotations?: { readOnlyHint?: boolean } }> }
    }
    expect(listBody.result.tools.map(t => t.name)).toEqual([
      'search_recipes',
      'parse_cook_query',
      'check_shelf_life',
      'check_incompatible_foods',
    ])
    expect(listBody.result.tools.every(t => t.annotations?.readOnlyHint === true)).toBe(true)

    const searchRes = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'search_recipes',
          arguments: { query: '冰箱里有番茄和鸡蛋，不要辣', limit: 3 },
        },
      }),
    })
    expect(searchRes.status).toBe(200)
    const searchBody = await searchRes.json() as {
      result: { structuredContent: { recipes: Array<{ name: string, shareUrl?: string }> } }
    }
    expect(searchBody.result.structuredContent.recipes.length).toBeGreaterThan(0)
    expect(searchBody.result.structuredContent.recipes[0]?.shareUrl).toMatch(/^https:\/\/cook\.yunle\.fun\/recipes\/share\/\?id=\d+$/)

    const keywordRes = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'search_recipes',
          arguments: { keyword: '番茄炒蛋', limit: 3 },
        },
      }),
    })
    expect(keywordRes.status).toBe(200)
    const keywordBody = await keywordRes.json() as {
      result: { structuredContent: { engine: string, recipes: Array<{ name: string, shareUrl?: string }> } }
    }
    expect(keywordBody.result.structuredContent.engine).toBe('search')
    expect(keywordBody.result.structuredContent.recipes.some(r => r.name.includes('番茄炒蛋'))).toBe(true)

    const shelfRes = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'check_shelf_life',
          arguments: { ingredients: ['西红柿', '鸡蛋'] },
        },
      }),
    })
    expect(shelfRes.status).toBe(200)
    const shelfBody = await shelfRes.json() as {
      result: { structuredContent: { items: Array<{ normalized: string, days: number }> } }
    }
    expect(shelfBody.result.structuredContent.items.map(i => i.normalized)).toEqual(['番茄', '鸡蛋'])

    const incompatRes = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: {
          name: 'check_incompatible_foods',
          arguments: { ingredients: ['牛奶', '韭菜'] },
        },
      }),
    })
    expect(incompatRes.status).toBe(200)
    const incompatBody = await incompatRes.json() as {
      result: { structuredContent: { warnings: unknown[] } }
    }
    expect(Array.isArray(incompatBody.result.structuredContent.warnings)).toBe(true)

    const badVersionEnvelope = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '1.0', id: 7, method: 'ping' }),
    })
    expect(badVersionEnvelope.status).toBe(400)
    expect(await badVersionEnvelope.json()).toMatchObject({ error: { code: -32600 } })

    const badIdEnvelope = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: true, method: 'ping' }),
    })
    expect(badIdEnvelope.status).toBe(400)
    expect(await badIdEnvelope.json()).toMatchObject({ error: { code: -32600 } })

    const badParamsEnvelope = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'ping', params: ['bad'] }),
    })
    expect(badParamsEnvelope.status).toBe(400)
    expect(await badParamsEnvelope.json()).toMatchObject({ error: { code: -32600 } })

    const badProtocolHeader = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2020-01-01',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping' }),
    })
    expect(badProtocolHeader.status).toBe(400)
    expect(await badProtocolHeader.json()).toMatchObject({ error: { code: -32600 } })

    const negotiatedInit = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 10,
        method: 'initialize',
        params: { protocolVersion: '2020-01-01' },
      }),
    })
    expect(negotiatedInit.status).toBe(200)
    expect(await negotiatedInit.json()).toMatchObject({
      result: { protocolVersion: '2025-03-26' },
    })

    const oversizedRes = await app.request('/v1/cook/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'ping', params: { pad: 'x'.repeat(40 * 1024) } }),
    })
    expect(oversizedRes.status).toBe(413)
    expect(await oversizedRes.json()).toMatchObject({ error: { code: -32600 } })
  })
})

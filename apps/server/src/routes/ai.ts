import type { Context, Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { AuthDependencies } from '../auth/verify.js'
import type { CookServerStore, QuotaTable } from '../storage/types.js'
import { createRequire } from 'node:module'
import process from 'node:process'
import {
  LoginRequiredError,
  UpstreamUnavailableError,
  verifyAccountMembership,
  verifyUserIdentity,
} from '../auth/verify.js'
import { requireCloudfunction } from '../lib/repo-paths.js'
import { QuotaLimitError } from '../storage/types.js'
import { setLegacyHeadersOnContext } from './standards.js'

interface LambdaHttpResult {
  statusCode: number
  headers?: Record<string, string>
  body: string
}

type LambdaHandler = (event: {
  httpMethod: string
  headers: Record<string, string>
  body: string
  isBase64Encoded?: boolean
}) => Promise<LambdaHttpResult>

interface IntentModule {
  createHandler: (deps: Record<string, unknown>) => LambdaHandler
  _internal: {
    IntentServiceError: new (code: string, diagnostic?: string) => Error
    createAdapters: (opts: { config: Record<string, unknown>, contract: unknown, fetchImpl?: typeof fetch, getModel?: () => unknown }) => {
      complete: (...args: unknown[]) => Promise<unknown>
    }
    readConfig: (env?: Record<string, string | undefined>) => Record<string, unknown>
  }
}

interface GuidanceModule {
  createHandler: (deps: Record<string, unknown>) => LambdaHandler
  _internal: {
    GuidanceServiceError: new (code: string, diagnostic?: string) => Error
    createAdapters: (opts: { config: Record<string, unknown>, fetchImpl?: typeof fetch, getModel?: () => unknown }) => {
      complete: (...args: unknown[]) => Promise<unknown>
    }
    readConfig: (env?: Record<string, string | undefined>) => Record<string, unknown>
  }
}

interface VisionModule {
  createHandler: (deps: Record<string, unknown>) => LambdaHandler
  _internal: {
    createAdapters: (config: Record<string, unknown>, fetchImpl?: typeof fetch, getModel?: () => unknown) => {
      recognize: (...args: unknown[]) => Promise<unknown>
    }
    readConfig: (env?: Record<string, string | undefined>) => Record<string, unknown>
  }
}

interface QuotaModule {
  QuotaError: new (code: string) => Error
}

interface VisionQuotaModule {
  VisionError: new (code: string) => Error
}

interface AppleAuthModule {
  createAppleJWSVerifier: (options?: { env?: Record<string, string | undefined> }) => (jws: string, opts?: { now?: () => number }) => Promise<unknown>
}

export interface AiRoutesOptions {
  store: CookServerStore
  env?: Record<string, string | undefined>
  authDeps?: AuthDependencies
  now?: () => number
  intentHandler?: LambdaHandler
  guidanceHandler?: LambdaHandler
  visionHandler?: LambdaHandler
  completeIntent?: (...args: unknown[]) => Promise<unknown>
  completeGuidance?: (...args: unknown[]) => Promise<unknown>
  recognizeVision?: (...args: unknown[]) => Promise<unknown>
  verifyAppleJWS?: (jws: string, opts?: { now?: () => number }) => Promise<unknown>
  intentConfig?: Record<string, unknown>
  guidanceConfig?: Record<string, unknown>
  visionConfig?: Record<string, unknown>
}

function normalizeHeaders(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {}
  headers.forEach((value, key) => {
    result[key] = value
  })
  return result
}

function sendLambdaResult(c: Context, result: LambdaHttpResult): Response {
  const status = (result.statusCode || 500) as ContentfulStatusCode
  const headers: Record<string, string> = { ...(result.headers ?? {}) }
  return c.body(result.body, status, headers)
}

const AI_SERVER_ERROR_CODES = new Set([
  'SERVICE_UNAVAILABLE',
  'GUIDANCE_NOT_DEPLOYED',
  'INVALID_MODEL_RESPONSE',
  'MODEL_TIMEOUT',
  'INTERNAL_ERROR',
])

function logAiFailure(route: 'cook_ai_intent' | 'cook_ai_guidance', code: string, diagnostic: string): void {
  const level = AI_SERVER_ERROR_CODES.has(code) ? 'error' : 'warn'
  const log = level === 'error' ? console.error : console.warn
  log(JSON.stringify({
    level,
    event: `${route}.failure`,
    code,
    diagnostic,
  }))
}

function tryRequireOptional<T>(relativePath: string): T | null {
  try {
    return requireCloudfunction<T>(relativePath)
  }
  catch {
    return null
  }
}

const requireFromModule = createRequire(import.meta.url)
const CLOUDBASE_ENV_ID = 'yunlefun-8g7ybcxc7345c490'
const MODEL_TIMEOUT_MS = 20_000

function createLazyCloudBaseModel(env: Record<string, string | undefined>) {
  let cachedModel: unknown
  return () => {
    if (!cachedModel) {
      const cloudbase = requireFromModule('@cloudbase/node-sdk') as {
        init: (opts: Record<string, unknown>) => { ai: () => { createModel: (name: string) => unknown } }
      }
      const secretId = (env.YUNLEFUN_AI_CLOUDBASE_SECRET_ID || env.TENCENTCLOUD_SECRETID || '').trim()
      const secretKey = (env.YUNLEFUN_AI_CLOUDBASE_SECRET_KEY || env.TENCENTCLOUD_SECRETKEY || '').trim()
      const modelApp = cloudbase.init({
        env: (env.YUNLEFUN_AI_CLOUDBASE_ENV_ID || CLOUDBASE_ENV_ID).trim(),
        timeout: MODEL_TIMEOUT_MS,
        ...(secretId && secretKey ? { secretId, secretKey } : {}),
      })
      cachedModel = modelApp.ai().createModel('cloudbase')
    }
    return cachedModel
  }
}

function createAuthBridge(
  ErrorClass: new (code: string, diagnostic?: string) => Error,
  authDeps: AuthDependencies,
  now: () => number,
) {
  return {
    async verifyIdentity(token: string) {
      try {
        return await verifyUserIdentity(token, authDeps)
      }
      catch (error) {
        if (error instanceof LoginRequiredError)
          throw new ErrorClass('LOGIN_REQUIRED')
        throw new ErrorClass('SERVICE_UNAVAILABLE', error instanceof Error ? error.message : 'identity_error')
      }
    },
    async readMembership(token: string, authProvider?: 'oidc' | 'cloudbase') {
      try {
        return await verifyAccountMembership(token, now(), authDeps, authProvider ?? 'oidc')
      }
      catch (error) {
        if (error instanceof LoginRequiredError)
          throw new ErrorClass('LOGIN_REQUIRED')
        if (error instanceof UpstreamUnavailableError)
          throw new ErrorClass('SERVICE_UNAVAILABLE', error.message)
        throw new ErrorClass('SERVICE_UNAVAILABLE', 'account_error')
      }
    },
  }
}

export function registerAiRoutes(app: Hono, options: AiRoutesOptions): void {
  const env = options.env ?? process.env
  const now = options.now ?? Date.now
  const authDeps = options.authDeps ?? {}
  const fetchImpl = authDeps.fetchImpl ?? globalThis.fetch

  const intentModule = requireCloudfunction<IntentModule>('cook-ai-intent/index.js')
  const { QuotaError: IntentQuotaError } = requireCloudfunction<QuotaModule>('cook-ai-intent/quota.js')
  const intentContract = tryRequireOptional('cook-ai-intent/contract.json')
  const intentCompatibleContracts = tryRequireOptional<unknown[]>('cook-ai-intent/compatible-contracts.json') ?? []
  const intentAppleAuth = requireCloudfunction<AppleAuthModule>('cook-ai-intent/apple-iap-auth.js')

  const guidanceModule = requireCloudfunction<GuidanceModule>('cook-ai-guidance/index.js')
  const { QuotaError: GuidanceQuotaError } = requireCloudfunction<QuotaModule>('cook-ai-guidance/quota.js')
  const guidanceSnapshot = tryRequireOptional('cook-ai-guidance/sources.json')
  const guidanceCompatibleVersions = tryRequireOptional('cook-ai-guidance/compatible-versions.json')
  const guidanceAppleAuth = requireCloudfunction<AppleAuthModule>('cook-ai-guidance/apple-iap-auth.js')

  const visionModule = requireCloudfunction<VisionModule>('cook-fridge-vision/index.js')
  const { VisionError } = requireCloudfunction<VisionQuotaModule>('cook-fridge-vision/quota.js')
  const visionAppleAuth = requireCloudfunction<AppleAuthModule>('cook-fridge-vision/apple-iap-auth.js')

  let defaultIntentAppleVerifier: ((jws: string, opts?: { now?: () => number }) => Promise<unknown>) | undefined
  let defaultGuidanceAppleVerifier: ((jws: string, opts?: { now?: () => number }) => Promise<unknown>) | undefined
  let defaultVisionAppleVerifier: ((jws: string, opts?: { now?: () => number }) => Promise<unknown>) | undefined

  const makeQuotaReserver = (
    table: QuotaTable,
    config: Record<string, unknown>,
    QuotaErrorClass: new (code: string) => Error,
  ) => {
    return async ({ uid, now: reserveNow }: { uid: string, now: number }) => {
      try {
        await options.store.reserveQuota(table, {
          uid,
          now: reserveNow,
          quotaSalt: String(config.quotaSalt ?? ''),
          userDailyLimit: Number(config.userDailyLimit ?? 0),
          ...(config.userMinuteLimit !== undefined ? { userMinuteLimit: Number(config.userMinuteLimit) } : {}),
          dailyRequestBudget: Number(config.dailyRequestBudget ?? 0),
        })
        await options.store.cleanupExpiredQuota(table, reserveNow).catch(() => undefined)
      }
      catch (error) {
        if (error instanceof QuotaLimitError)
          throw new QuotaErrorClass(error.code)
        throw new QuotaErrorClass('SERVICE_UNAVAILABLE')
      }
    }
  }

  const getCloudBaseModel = createLazyCloudBaseModel(env)

  const intentConfig = options.intentConfig ?? Object.freeze(intentModule._internal.readConfig(env))
  const intentAdapters = intentModule._internal.createAdapters({
    config: intentConfig,
    contract: intentContract,
    fetchImpl,
    getModel: getCloudBaseModel,
  })
  const intentHandler: LambdaHandler = options.intentHandler ?? intentModule.createHandler({
    ...createAuthBridge(intentModule._internal.IntentServiceError, authDeps, now),
    complete: options.completeIntent ?? intentAdapters.complete,
    verifyAppleJWS: options.verifyAppleJWS ?? ((jws: string, opts?: { now?: () => number }) => {
      defaultIntentAppleVerifier ??= intentAppleAuth.createAppleJWSVerifier({ env })
      return defaultIntentAppleVerifier(jws, opts)
    }),
    config: intentConfig,
    contract: intentContract,
    compatibleContracts: intentCompatibleContracts,
    now,
    logFailure: (code: string, diagnostic: string) => logAiFailure('cook_ai_intent', code, diagnostic),
    reserveQuota: makeQuotaReserver('ai_quota', intentConfig, IntentQuotaError),
  })

  const guidanceConfig = options.guidanceConfig ?? Object.freeze(guidanceModule._internal.readConfig(env))
  const guidanceAdapters = guidanceModule._internal.createAdapters({
    config: guidanceConfig,
    fetchImpl,
    getModel: getCloudBaseModel,
  })
  const guidanceHandler: LambdaHandler = options.guidanceHandler ?? guidanceModule.createHandler({
    ...createAuthBridge(guidanceModule._internal.GuidanceServiceError, authDeps, now),
    complete: options.completeGuidance ?? guidanceAdapters.complete,
    verifyAppleJWS: options.verifyAppleJWS ?? ((jws: string, opts?: { now?: () => number }) => {
      defaultGuidanceAppleVerifier ??= guidanceAppleAuth.createAppleJWSVerifier({ env })
      return defaultGuidanceAppleVerifier(jws, opts)
    }),
    config: guidanceConfig,
    snapshot: guidanceSnapshot,
    compatibleVersions: guidanceCompatibleVersions,
    now,
    logFailure: (code: string, diagnostic: string) => logAiFailure('cook_ai_guidance', code, diagnostic),
    reserveQuota: makeQuotaReserver('ai_quota', guidanceConfig, GuidanceQuotaError),
  })

  const visionConfig = options.visionConfig ?? Object.freeze(visionModule._internal.readConfig(env))
  const visionAdapters = visionModule._internal.createAdapters(visionConfig, fetchImpl, getCloudBaseModel)
  const visionAuth = createAuthBridge(VisionError, authDeps, now)
  const visionHandler: LambdaHandler = options.visionHandler ?? visionModule.createHandler({
    config: visionConfig,
    verifyIdentity: visionAuth.verifyIdentity,
    readMembership: visionAuth.readMembership,
    recognize: options.recognizeVision ?? visionAdapters.recognize,
    verifyAppleJWS: options.verifyAppleJWS ?? ((jws: string, opts?: { now?: () => number }) => {
      defaultVisionAppleVerifier ??= visionAppleAuth.createAppleJWSVerifier({ env })
      return defaultVisionAppleVerifier(jws, opts)
    }),
    admit: async (uid: string, admitNow: number) => {
      await makeQuotaReserver('fridge_vision_quota', visionConfig, VisionError)({ uid, now: admitNow })
    },
    now,
  })

  async function forwardRestActionPost(c: Context, handler: LambdaHandler, injectedAction: 'parse' | 'guidance'): Promise<Response> {
    const raw = await c.req.text()
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    }
    catch {
      return c.json({ ok: false, code: 'INVALID_REQUEST' }, 400)
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || 'action' in parsed)
      return c.json({ ok: false, code: 'INVALID_REQUEST' }, 400)
    const rewrittenBody = JSON.stringify({ action: injectedAction, ...parsed })
    return sendLambdaResult(c, await handler({
      httpMethod: 'POST',
      headers: normalizeHeaders(c.req.raw.headers),
      body: rewrittenBody,
    }))
  }

  // Canonical REST AI Intent routes
  app.get('/v1/cook/ai/intent/capabilities', async (c) => {
    const raw = await c.req.text()
    if (raw.length > 0)
      return c.json({ ok: false, code: 'INVALID_REQUEST' }, 400)
    return sendLambdaResult(c, await intentHandler({
      httpMethod: 'POST',
      headers: normalizeHeaders(c.req.raw.headers),
      body: JSON.stringify({ action: 'capabilities' }),
    }))
  })
  app.post('/v1/cook/ai/intent', c => forwardRestActionPost(c, intentHandler, 'parse'))

  // Canonical REST AI Step Guidance routes
  app.get('/v1/cook/ai/guidance/capabilities', async (c) => {
    const raw = await c.req.text()
    if (raw.length > 0)
      return c.json({ ok: false, code: 'INVALID_REQUEST' }, 400)
    return sendLambdaResult(c, await guidanceHandler({
      httpMethod: 'POST',
      headers: normalizeHeaders(c.req.raw.headers),
      body: JSON.stringify({ action: 'capabilities' }),
    }))
  })
  app.post('/v1/cook/ai/guidance', c => forwardRestActionPost(c, guidanceHandler, 'guidance'))

  // Canonical REST Fridge Vision routes
  app.get('/v1/cook/ai/fridge-vision/capabilities', async (c) => {
    return sendLambdaResult(c, await visionHandler({
      httpMethod: 'GET',
      headers: normalizeHeaders(c.req.raw.headers),
      body: await c.req.text(),
    }))
  })
  app.post('/v1/cook/ai/fridge-vision', async (c) => {
    return sendLambdaResult(c, await visionHandler({
      httpMethod: 'POST',
      headers: normalizeHeaders(c.req.raw.headers),
      body: await c.req.text(),
    }))
  })

  // Legacy aliases with RFC 9745/8594 deprecation headers
  app.post('/cook-ai-intent', async (c) => {
    setLegacyHeadersOnContext(c, 'https://api.yunle.fun/v1/cook/ai/intent')
    return sendLambdaResult(c, await intentHandler({
      httpMethod: 'POST',
      headers: normalizeHeaders(c.req.raw.headers),
      body: await c.req.text(),
    }))
  })

  app.post('/cook-ai-guidance', async (c) => {
    setLegacyHeadersOnContext(c, 'https://api.yunle.fun/v1/cook/ai/guidance')
    return sendLambdaResult(c, await guidanceHandler({
      httpMethod: 'POST',
      headers: normalizeHeaders(c.req.raw.headers),
      body: await c.req.text(),
    }))
  })

  app.get('/cook-fridge-vision', async (c) => {
    setLegacyHeadersOnContext(c, 'https://api.yunle.fun/v1/cook/ai/fridge-vision/capabilities')
    return sendLambdaResult(c, await visionHandler({
      httpMethod: 'GET',
      headers: normalizeHeaders(c.req.raw.headers),
      body: await c.req.text(),
    }))
  })

  app.post('/cook-fridge-vision', async (c) => {
    setLegacyHeadersOnContext(c, 'https://api.yunle.fun/v1/cook/ai/fridge-vision')
    return sendLambdaResult(c, await visionHandler({
      httpMethod: 'POST',
      headers: normalizeHeaders(c.req.raw.headers),
      body: await c.req.text(),
    }))
  })
}

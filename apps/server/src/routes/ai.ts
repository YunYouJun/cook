import type { Context, Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { AuthDependencies } from '../auth/verify.js'
import type { CookServerStore, QuotaTable } from '../storage/types.js'
import process from 'node:process'
import {
  LoginRequiredError,
  UpstreamUnavailableError,
  verifyAccountMembership,
  verifyUserIdentity,
} from '../auth/verify.js'
import {
  CookAiRuntimeError,
  createCookAiRuntimeClient,
  readCookAiRuntimeConfig,
} from '../lib/ai-runtime-client.js'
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
    createAdapters: (opts: { config: Record<string, unknown>, contract: unknown, fetchImpl?: typeof fetch }) => {
      complete: (...args: unknown[]) => Promise<unknown>
    }
    modelPrompt: (contract: unknown) => string
    readConfig: (env?: Record<string, string | undefined>) => Record<string, unknown>
  }
}

interface GuidanceModule {
  createHandler: (deps: Record<string, unknown>) => LambdaHandler
  _internal: {
    GuidanceServiceError: new (code: string, diagnostic?: string) => Error
    createAdapters: (opts: { config: Record<string, unknown>, fetchImpl?: typeof fetch }) => {
      complete: (...args: unknown[]) => Promise<unknown>
    }
    guidancePrompt: (context: unknown) => string
    modelUserMessage: (context: unknown) => string
    readConfig: (env?: Record<string, string | undefined>) => Record<string, unknown>
  }
}

interface VisionModule {
  createHandler: (deps: Record<string, unknown>) => LambdaHandler
  _internal: {
    FRIDGE_VISION_PROMPT: string
    createAdapters: (config: Record<string, unknown>, fetchImpl?: typeof fetch) => {
      recognize: (...args: unknown[]) => Promise<unknown>
    }
    readConfig: (env?: Record<string, string | undefined>) => Record<string, unknown>
    validateNames: (value: unknown) => string[]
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
    async readMembership(token: string) {
      try {
        return await verifyAccountMembership(token, now(), authDeps)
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

  const aiRuntimeConfig = readCookAiRuntimeConfig(env)
  const aiRuntimeClient = aiRuntimeConfig.enabled
    ? createCookAiRuntimeClient({
        origin: aiRuntimeConfig.origin,
        signingSecret: aiRuntimeConfig.signingSecret,
        fetchImpl,
      })
    : null

  const intentConfig = options.intentConfig ?? Object.freeze(intentModule._internal.readConfig(env))
  const intentAdapters = intentModule._internal.createAdapters({
    config: intentConfig,
    contract: intentContract,
    fetchImpl,
  })
  const defaultCompleteIntent = aiRuntimeClient && intentConfig.useAiRuntime === true
    ? async (text: string, selectedContract: unknown, uid: string) => {
      try {
        return await aiRuntimeClient.completeJson({
          capability: 'json-text',
          uid: uid || 'cook-user',
          messages: [
            { role: 'system', content: intentModule._internal.modelPrompt(selectedContract ?? intentContract) },
            { role: 'user', content: text },
          ],
          maxOutputTokens: 2048,
          temperatureMilli: 0,
          timeoutMs: 20_000,
        })
      }
      catch (error) {
        if (error instanceof CookAiRuntimeError)
          throw new intentModule._internal.IntentServiceError(error.code, 'ai_runtime')
        throw new intentModule._internal.IntentServiceError('SERVICE_UNAVAILABLE', 'ai_runtime')
      }
    }
    : intentAdapters.complete
  const intentHandler: LambdaHandler = options.intentHandler ?? intentModule.createHandler({
    ...createAuthBridge(intentModule._internal.IntentServiceError, authDeps, now),
    complete: options.completeIntent ?? defaultCompleteIntent,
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
  })
  const defaultCompleteGuidance = aiRuntimeClient && guidanceConfig.useAiRuntime === true
    ? async (context: unknown, uid: string) => {
      try {
        return await aiRuntimeClient.completeJson({
          capability: 'json-text',
          uid: uid || 'cook-user',
          messages: [
            { role: 'system', content: guidanceModule._internal.guidancePrompt(context) },
            { role: 'user', content: guidanceModule._internal.modelUserMessage(context) },
          ],
          maxOutputTokens: 1400,
          temperatureMilli: 0,
          timeoutMs: 20_000,
        })
      }
      catch (error) {
        if (error instanceof CookAiRuntimeError)
          throw new guidanceModule._internal.GuidanceServiceError(error.code, 'ai_runtime')
        throw new guidanceModule._internal.GuidanceServiceError('SERVICE_UNAVAILABLE', 'ai_runtime')
      }
    }
    : guidanceAdapters.complete
  const guidanceHandler: LambdaHandler = options.guidanceHandler ?? guidanceModule.createHandler({
    ...createAuthBridge(guidanceModule._internal.GuidanceServiceError, authDeps, now),
    complete: options.completeGuidance ?? defaultCompleteGuidance,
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
  const visionAdapters = visionModule._internal.createAdapters(visionConfig, fetchImpl)
  const defaultRecognizeVision = aiRuntimeClient && visionConfig.useAiRuntime === true
    ? async (image: string, uid: string) => {
      try {
        const decoded = await aiRuntimeClient.completeJson({
          capability: 'json-vision',
          uid: uid || 'cook-user',
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: visionModule._internal.FRIDGE_VISION_PROMPT },
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${image}` } },
              ],
            },
          ],
          maxOutputTokens: 600,
          temperatureMilli: 100,
          timeoutMs: 23_000,
        }) as Record<string, unknown>
        if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)
          || !Array.isArray(decoded.ingredients) || Object.keys(decoded).length !== 1) {
          throw new VisionError('INVALID_MODEL_RESPONSE')
        }
        return visionModule._internal.validateNames(decoded.ingredients)
      }
      catch (error) {
        if (error instanceof VisionError)
          throw error
        if (error instanceof CookAiRuntimeError)
          throw new VisionError(error.code)
        throw new VisionError('SERVICE_UNAVAILABLE')
      }
    }
    : visionAdapters.recognize
  const visionAuth = createAuthBridge(VisionError, authDeps, now)
  const visionHandler: LambdaHandler = options.visionHandler ?? visionModule.createHandler({
    config: visionConfig,
    verifyIdentity: visionAuth.verifyIdentity,
    readMembership: visionAuth.readMembership,
    recognize: options.recognizeVision ?? defaultRecognizeVision,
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

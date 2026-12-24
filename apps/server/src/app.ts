import type { CookCatalogData } from '@yunyoujun/cook/mcp'
import type { AuthDependencies } from './auth/verify.js'
import type { AiRoutesOptions } from './routes/ai.js'
import type { FeedbackRoutesOptions } from './routes/feedback.js'
import type { CookServerStore } from './storage/types.js'
import process from 'node:process'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { createInternalAccountClient } from './auth/verify.js'
import { registerAiRoutes } from './routes/ai.js'
import { registerFeedbackRoutes } from './routes/feedback.js'
import { registerMcpRoutes } from './routes/mcp.js'
import { registerUserDataRoutes } from './routes/user-data.js'
import { createMemoryCookStore } from './storage/memory.js'

const DEFAULT_ALLOWED_ORIGINS = new Set([
  'https://cook.yunyoujun.cn',
  'https://cook.yunle.fun',
])
const LOCALHOST_ORIGIN_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/

function isAllowedOrigin(origin: string | undefined, allowedOrigins: Set<string>): string | null {
  if (!origin)
    return null
  if (allowedOrigins.has(origin) || LOCALHOST_ORIGIN_RE.test(origin))
    return origin
  return null
}

export interface CookServerAppOptions {
  store?: CookServerStore
  env?: Record<string, string | undefined>
  authDeps?: AuthDependencies
  now?: () => number
  checkAccountDeletionBlocksSync?: (uid: string) => Promise<boolean>
  submitAppFeedback?: FeedbackRoutesOptions['submitAppFeedback']
  ai?: Omit<AiRoutesOptions, 'store' | 'env' | 'authDeps' | 'now'>
  catalog?: CookCatalogData
}

export function createCookServerApp(options: CookServerAppOptions = {}): Hono {
  const env = options.env ?? process.env
  const store = options.store ?? createMemoryCookStore()
  const app = new Hono()

  const extraOrigins = (env.COOK_CORS_ORIGINS ?? '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean)
  const allowedOrigins = new Set([...DEFAULT_ALLOWED_ORIGINS, ...extraOrigins])

  const accountApiBase = (env.COOK_FINANCE_ACCOUNT_API_URL ?? '').trim().replace(/\/+$/, '')
  const resolvedAuthDeps: AuthDependencies = {
    identityUrl: (env.COOK_AUTH_USERINFO_URL ?? '').trim() || undefined,
    accountUrl: accountApiBase ? `${accountApiBase}/v1/account/me` : undefined,
    ...options.authDeps,
  }
  const internalAccountClient = createInternalAccountClient({
    baseUrl: accountApiBase,
    internalToken: env.ACCOUNT_API_INTERNAL_TOKEN,
    fetchImpl: resolvedAuthDeps.fetchImpl,
  })

  app.use('*', cors({
    origin: origin => isAllowedOrigin(origin, allowedOrigins),
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Cook-Owner-Digest', 'X-Cook-Token', 'Mcp-Session-Id', 'MCP-Protocol-Version'],
    exposeHeaders: ['Deprecation', 'Sunset', 'Link', 'Mcp-Session-Id'],
    credentials: false,
    maxAge: 86_400,
  }))

  app.use('*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
  })

  app.get('/healthz', c => c.json({ ok: true }))
  app.get('/v1/cook/health', c => c.json({ ok: true, service: 'cook-api' }))
  app.get('/readyz', async (c) => {
    try {
      await store.ping()
      return c.json({ ok: true })
    }
    catch {
      return c.json({ ok: false, code: 'NOT_READY' }, 503)
    }
  })

  registerUserDataRoutes(app, {
    store,
    authDeps: resolvedAuthDeps,
    now: options.now,
    bridgeToken: env.COOK_BRIDGE_TOKEN,
    internalAccountClient,
    checkAccountDeletionBlocksSync: options.checkAccountDeletionBlocksSync,
  })

  registerFeedbackRoutes(app, {
    store,
    env,
    now: options.now,
    submitAppFeedback: options.submitAppFeedback,
  })

  registerAiRoutes(app, {
    store,
    env,
    authDeps: resolvedAuthDeps,
    now: options.now,
    ...options.ai,
  })

  registerMcpRoutes(app, {
    catalog: options.catalog,
  })

  app.notFound(c => c.json({ ok: false, code: 'NOT_FOUND' }, 404))
  return app
}

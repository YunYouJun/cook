import type { Context, Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { CookServerStore, FeedbackEnvironment } from '../storage/types.js'
import { Buffer } from 'node:buffer'
import { createHash, timingSafeEqual } from 'node:crypto'
import process from 'node:process'
import { extractBearerToken } from '../auth/verify.js'
import { requireCloudfunction } from '../lib/repo-paths.js'
import { setLegacyHeadersOnContext } from './standards.js'

const PRODUCTION_ORIGINS = new Set(['https://cook.yunyoujun.cn', 'https://cook.yunle.fun'])
const LINK_ISSUES = new Set(['', 'unavailable', 'loading', 'login', 'wrong-content', 'other'])
const KINDS = new Set(['video', 'text', 'stuff', 'info', 'other'])
const MODES = new Set(['loose', 'strict', 'survival'])
const SIGNAL_TYPES = new Set(['empty', 'open'])
const CATEGORIES = new Set(['bug', 'idea', 'recipe', 'other'])
const PLATFORMS = new Set(['web', 'ios', 'android'])
const PUBLIC_ACTIONS = new Set(['report', 'signal', 'feedback'])

const DAILY_QUOTA = 200
const MAX_NOTE = 200
const MAX_NAME = 100
const MAX_STUFF = 12
const MAX_WORD = 20
const MAX_MESSAGE = 500
const MAX_CONTACT = 100
const MAX_BODY = 4096
const DEVICE_ID_RE = /^[\w-]{16,64}$/

export type SubmitAppFeedbackFn = (input: {
  category: string
  note: string
  contact: string
  source: { platform: string, version: string, context?: Record<string, unknown>, environment: FeedbackEnvironment }
  reporter: { key: string, uid: string }
  day: string
  submissionId: unknown
}) => Promise<Record<string, unknown>>

const { submitAppFeedback: defaultSubmitAppFeedback } = requireCloudfunction<{ submitAppFeedback: SubmitAppFeedbackFn }>('cook-feedback/support.js')

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32)
}

function today(now: number): string {
  return new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

function isWord(value: unknown, max = MAX_WORD): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max
}

function isIndex(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max
}

function readContext(value: unknown, platform: string, environment: FeedbackEnvironment): Record<string, unknown> | undefined | null {
  if (value === undefined)
    return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return null
  const record = value as Record<string, unknown>
  const { entryPoint, origin = '', path = '', build = '', recipeVersion = '' } = record
  if (!['recipe-detail', 'app-feedback', 'search'].includes(String(entryPoint))
    || typeof build !== 'string' || !/^[\w.+-]{0,64}$/.test(build)
    || typeof recipeVersion !== 'string' || !/^[a-f0-9]{0,64}$/.test(recipeVersion)
    || typeof path !== 'string' || path.length > 200 || (path && !/^\/[\w/%.-]*$/.test(path))) {
    return null
  }
  if (typeof origin !== 'string' || origin.length > 200)
    return null
  if (origin) {
    try {
      const url = new URL(origin)
      if (!['https:', 'http:'].includes(url.protocol) || url.origin !== origin)
        return null
    }
    catch {
      return null
    }
  }
  if (platform === 'web' && environment === 'production' && !PRODUCTION_ORIGINS.has(origin))
    return null
  return { entryPoint, origin, path, build, recipeVersion }
}

function readSource(event: Record<string, unknown>, environment: FeedbackEnvironment) {
  const platform = typeof event.platform === 'string' ? event.platform : (event.platform === undefined ? 'web' : '')
  const version = typeof event.version === 'string' ? event.version : (event.version === undefined ? '' : '')
  if (!PLATFORMS.has(platform) || (version && !isWord(version, 32)))
    return null
  const context = readContext(event.context, platform, environment)
  if (context === null)
    return null
  return { platform, version, ...(context ? { context } : {}), environment }
}

function readRecipeSources(event: Record<string, unknown>): { sourceBv?: string, sourceLink?: string } | null {
  if (event.sourceBv === undefined && event.sourceLink === undefined)
    return {}
  const sourceBv = event.sourceBv ?? ''
  const sourceLink = event.sourceLink ?? ''
  if (typeof sourceBv !== 'string' || (sourceBv && !/^(?:BV[0-9A-Za-z]{10}|av\d+)$/.test(sourceBv)) || typeof sourceLink !== 'string' || sourceLink.length > 2048)
    return null
  if (sourceLink) {
    try {
      const url = new URL(sourceLink)
      if (url.protocol !== 'https:' || url.username || url.password)
        return null
    }
    catch {
      return null
    }
  }
  if ((event.kind === 'video' && !sourceBv) || (event.kind === 'text' && !sourceLink))
    return null
  return { sourceBv, sourceLink }
}

function readSelection(event: Record<string, unknown>) {
  const stuff = Array.isArray(event.stuff) ? event.stuff : null
  if (!stuff || !stuff.length || stuff.length > MAX_STUFF || !stuff.every(item => isWord(item)))
    return null
  const tool = event.tool ?? ''
  const mode = event.mode ?? 'loose'
  if ((tool && !isWord(tool)) || typeof mode !== 'string' || !MODES.has(mode))
    return null
  return { stuff: [...new Set(stuff.map(item => String(item).trim()))].sort(), tool: String(tool), mode }
}

function sameToken(given: string, expected: string): boolean {
  if (!given || !expected)
    return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

function statusForFailure(code: string): ContentfulStatusCode {
  switch (code) {
    case 'RATE_LIMITED':
      return 429
    case 'SUPPORT_UNAVAILABLE':
      return 503
    case 'SUBMISSION_CONFLICT':
      return 409
    case 'INTERNAL_ERROR':
      return 500
    default:
      return 400
  }
}

export interface FeedbackRoutesOptions {
  store: CookServerStore
  env?: Record<string, string | undefined>
  now?: () => number
  submitAppFeedback?: SubmitAppFeedbackFn
}

export function registerFeedbackRoutes(app: Hono, options: FeedbackRoutesOptions): void {
  const env = options.env ?? process.env
  const now = options.now ?? Date.now
  const submitSupport = options.submitAppFeedback ?? defaultSubmitAppFeedback

  function isTestRouteEnabled(): boolean {
    return env.COOK_FEEDBACK_TEST_ENABLED !== 'false'
  }

  async function handlePost(c: Context, environment: FeedbackEnvironment): Promise<Response> {
    if (environment === 'test' && !isTestRouteEnabled())
      return c.json({ ok: false, code: 'NOT_FOUND' }, 404)

    const rawText = await c.req.text()
    if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY)
      return c.json({ ok: false, code: 'INVALID_BODY' }, 400)
    let parsed: unknown
    try {
      parsed = JSON.parse(rawText)
    }
    catch {
      return c.json({ ok: false, code: 'INVALID_BODY' }, 400)
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return c.json({ ok: false, code: 'INVALID_BODY' }, 400)
    const data = parsed as Record<string, unknown>
    if (typeof data.action !== 'string' || !PUBLIC_ACTIONS.has(data.action))
      return c.json({ ok: false, code: 'INVALID_BODY' }, 400)

    const origin = c.req.header('origin')
    if (environment === 'production' && origin && !PRODUCTION_ORIGINS.has(origin))
      return c.json({ ok: false, code: 'ENVIRONMENT_MISMATCH' }, 400)
    if ((data.environment !== undefined && data.environment !== environment)
      || (environment === 'test' && data.environment !== 'test')) {
      return c.json({ ok: false, code: 'ENVIRONMENT_MISMATCH' }, 400)
    }

    if (typeof data.deviceId !== 'string' || !DEVICE_ID_RE.test(data.deviceId))
      return c.json({ ok: false, code: 'REPORTER_REQUIRED' }, 400)
    const reporter = { key: hash(`device:${data.deviceId}`), uid: '' }
    const ts = now()
    const day = today(ts)

    let result: Record<string, unknown>
    if (data.action === 'report') {
      const { recipeId, recipeName, kind } = data
      const note = typeof data.note === 'string' ? data.note.trim().slice(0, MAX_NOTE) : ''
      const source = readSource(data, environment)
      const recipeSources = readRecipeSources(data)
      const linkIssue = data.linkIssue ?? ''
      if (!isIndex(recipeId, 1e6) || !isWord(recipeName, MAX_NAME) || typeof kind !== 'string' || !KINDS.has(kind)
        || !source || !recipeSources || typeof linkIssue !== 'string' || !LINK_ISSUES.has(linkIssue)
        || (linkIssue && !['video', 'text'].includes(kind))) {
        return c.json({ ok: false, code: 'INVALID_REPORT' }, 400)
      }
      if (!await options.store.takeFeedbackQuota(environment, reporter.key, day, DAILY_QUOTA))
        return c.json({ ok: false, code: 'RATE_LIMITED' }, 429)

      const id = hash(`${reporter.key}|${recipeId}|${kind}|${day}`)
      await options.store.saveRecipeReport(environment, id, {
        recipeId,
        recipeName: recipeName.trim(),
        kind,
        ...(data.linkIssue !== undefined ? { linkIssue } : {}),
        note,
        ...source,
        ...recipeSources,
        reporter: reporter.key,
        uid: reporter.uid,
        day,
        createdAt: ts,
      }, ts)
      result = { ok: true }
    }
    else if (data.action === 'feedback') {
      const { category } = data
      const note = typeof data.note === 'string' ? data.note.trim() : ''
      const contact = typeof data.contact === 'string' ? data.contact.trim() : ''
      const source = readSource(data, environment)
      if (typeof category !== 'string' || !CATEGORIES.has(category) || !note || note.length > MAX_MESSAGE || contact.length > MAX_CONTACT || !source)
        return c.json({ ok: false, code: 'INVALID_FEEDBACK' }, 400)
      const submissionId = data.submissionId
      if (submissionId !== undefined && (typeof submissionId !== 'string' || !/^[\w-]{8,128}$/.test(submissionId)))
        return c.json({ ok: false, code: 'INVALID_FEEDBACK' }, 400)
      if (!await options.store.takeFeedbackQuota(environment, reporter.key, day, DAILY_QUOTA))
        return c.json({ ok: false, code: 'RATE_LIMITED' }, 429)

      if (environment === 'test') {
        const id = hash(`${reporter.key}|${submissionId || JSON.stringify([category, note, contact, day])}`)
        await options.store.saveAppFeedback(environment, id, { category, note, contact, ...source, createdAt: ts }, ts)
        result = { ok: true, receipt: { id: `test_${id}`, productId: 'cook', status: 'received', createdAt: new Date(ts).toISOString() } }
      }
      else {
        result = await submitSupport({ category, note, contact, source, reporter, day, submissionId })
      }
    }
    else {
      const selection = readSelection(data)
      const source = readSource(data, environment)
      if (!selection || !source || typeof data.type !== 'string' || !SIGNAL_TYPES.has(data.type))
        return c.json({ ok: false, code: 'INVALID_SIGNAL' }, 400)
      const open = data.type === 'open'
      if (open && (!isIndex(data.recipeId, 1e6) || !isIndex(data.rank, 999)))
        return c.json({ ok: false, code: 'INVALID_SIGNAL' }, 400)
      if (!await options.store.takeFeedbackQuota(environment, reporter.key, day, DAILY_QUOTA))
        return c.json({ ok: false, code: 'RATE_LIMITED' }, 429)

      const recipeId = open ? (data.recipeId as number) : -1
      const rank = open ? (data.rank as number) : 0
      const key = [data.type, selection.stuff.join('、'), selection.tool, selection.mode, recipeId]
      if (source.platform !== 'web')
        key.push(source.platform)
      const id = hash(key.join('|'))
      await options.store.upsertSearchSignal(
        environment,
        id,
        {
          type: data.type,
          ...selection,
          recipeId,
          platform: source.platform,
          count: 1,
          rankSum: rank,
          firstDay: day,
          lastDay: day,
          lastVersion: source.version,
        },
        { rank, day, version: source.version },
        ts,
      )
      result = { ok: true }
    }

    if (result.ok)
      return c.json(result, 200)
    const code = typeof result.code === 'string' ? result.code : 'INTERNAL_ERROR'
    return c.json(result, statusForFailure(code))
  }

  async function handleExport(c: Context, environment: FeedbackEnvironment): Promise<Response> {
    if (environment === 'test' && !isTestRouteEnabled())
      return c.json({ ok: false, code: 'NOT_FOUND' }, 404)
    const token = c.req.header('x-cook-token') || extractBearerToken(c.req.raw.headers)
    if (!sameToken(token, env.COOK_FEEDBACK_EXPORT_TOKEN || ''))
      return c.json({ ok: false, code: 'UNAUTHORIZED' }, 401)
    const since = Number(c.req.query('since'))
    const exported = await options.store.exportFeedback(environment, since)
    return c.json({ ok: true, ...exported })
  }

  app.post('/v1/cook/feedback', c => handlePost(c, 'production'))
  app.get('/v1/cook/feedback', c => handleExport(c, 'production'))
  app.post('/v1/cook/feedback/test', c => handlePost(c, 'test'))
  app.get('/v1/cook/feedback/test', c => handleExport(c, 'test'))

  // Legacy RPC paths with RFC 9745/8594 deprecation headers.
  app.post('/cook-feedback', (c) => {
    setLegacyHeadersOnContext(c, 'https://api.yunle.fun/v1/cook/feedback')
    return handlePost(c, 'production')
  })
  app.get('/cook-feedback', (c) => {
    setLegacyHeadersOnContext(c, 'https://api.yunle.fun/v1/cook/feedback')
    return handleExport(c, 'production')
  })
  app.post('/cook-feedback-test', (c) => {
    setLegacyHeadersOnContext(c, 'https://api.yunle.fun/v1/cook/feedback/test')
    return handlePost(c, 'test')
  })
  app.get('/cook-feedback-test', (c) => {
    setLegacyHeadersOnContext(c, 'https://api.yunle.fun/v1/cook/feedback/test')
    return handleExport(c, 'test')
  })
}

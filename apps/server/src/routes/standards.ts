import type { Context } from 'hono'

const PUBLIC_ROUTE_RE = /^\/v[1-9]\d*\/[a-z][a-z0-9-]*(?:\/(?:[a-z0-9-]+|:[a-zA-Z0-9]+|\*))*$/
const INTERNAL_ROUTE_RE = /^\/internal\/v1\/[a-z][a-z0-9-]*(?:\/(?:[a-z0-9-]+|:[a-zA-Z0-9]+|\*))*$/

export type RoutePathValidationResult
  = | { ok: true }
    | { ok: false, reason: string }

export const CANONICAL_COOK_ROUTES = [
  '/healthz',
  '/readyz',
  '/v1/cook/health',
  '/v1/cook/user-data/capabilities',
  '/v1/cook/user-data',
  '/v1/cook/user-data/sync',
  '/v1/cook/feedback',
  '/v1/cook/feedback/test',
  '/v1/cook/ai/intent/capabilities',
  '/v1/cook/ai/intent',
  '/v1/cook/ai/guidance/capabilities',
  '/v1/cook/ai/guidance',
  '/v1/cook/ai/fridge-vision/capabilities',
  '/v1/cook/ai/fridge-vision',
  '/v1/cook/mcp',
] as const

export const LEGACY_DEPRECATION_DATE = '2026-12-07T00:00:00Z'
export const LEGACY_SUNSET_DATE = '2027-06-07T00:00:00Z'

/**
 * Validate a route path against api.yunle.fun canonical routing standards.
 */
export function validateCanonicalRoutePath(path: string): RoutePathValidationResult {
  if (path === '/healthz' || path === '/readyz')
    return { ok: true }

  if (!path.startsWith('/'))
    return { ok: false, reason: `Route must start with '/': ${path}` }

  const staticSegments = path
    .split('/')
    .filter(Boolean)
    .filter(seg => !seg.startsWith(':') && seg !== '*')

  for (const seg of staticSegments) {
    if (seg.includes('_'))
      return { ok: false, reason: `Route segment must use kebab-case, not snake_case: ${path}` }
    if (seg !== seg.toLowerCase())
      return { ok: false, reason: `Route segment must be lowercase: ${path}` }
    if (seg.endsWith('-api'))
      return { ok: false, reason: `Route segment must not carry '-api' suffix: ${path}` }
  }

  if (path.startsWith('/internal/')) {
    if (!INTERNAL_ROUTE_RE.test(path))
      return { ok: false, reason: `Internal route must match /internal/v1/...: ${path}` }
    return { ok: true }
  }

  if (!PUBLIC_ROUTE_RE.test(path))
    return { ok: false, reason: `Public route must match /v{major}/{domain}/{resource}: ${path}` }

  return { ok: true }
}

export interface DeprecationHeaderOptions {
  deprecation?: string | Date | boolean
  sunset?: string | Date
  link?: string
  successor: string
}

function parseDeprecationSeconds(value: string | Date | boolean): number {
  if (value === true)
    return 0
  if (value === false)
    throw new TypeError('Deprecation header value cannot be false')
  if (value instanceof Date) {
    const ms = value.getTime()
    if (!Number.isFinite(ms))
      throw new TypeError('Invalid Deprecation Date')
    return Math.floor(ms / 1000)
  }
  const trimmed = value.trim()
  if (/^@-?\d+$/.test(trimmed))
    return Number(trimmed.slice(1))
  const parsed = Date.parse(trimmed)
  if (Number.isFinite(parsed))
    return Math.floor(parsed / 1000)
  throw new TypeError(`Unsupported RFC 9745 Deprecation header value: ${value}`)
}

function parseSunset(value: string | Date): { headerValue: string, seconds: number } {
  if (value instanceof Date) {
    const ms = value.getTime()
    if (!Number.isFinite(ms))
      throw new TypeError('Invalid Sunset Date')
    return { headerValue: value.toUTCString(), seconds: Math.floor(ms / 1000) }
  }
  const trimmed = value.trim()
  const parsed = Date.parse(trimmed)
  if (!Number.isFinite(parsed))
    throw new TypeError(`Invalid Sunset HTTP-date: ${value}`)
  return { headerValue: new Date(parsed).toUTCString(), seconds: Math.floor(parsed / 1000) }
}

/**
 * Attach RFC 9745 Deprecation, RFC 8594 Sunset, and Link rel="successor-version" headers.
 */
export function applyDeprecationHeaders(headers: Headers, opts: DeprecationHeaderOptions): void {
  const deprecationSeconds = parseDeprecationSeconds(opts.deprecation ?? LEGACY_DEPRECATION_DATE)
  headers.set('Deprecation', `@${deprecationSeconds}`)
  const sunset = parseSunset(opts.sunset ?? LEGACY_SUNSET_DATE)
  if (sunset.seconds < deprecationSeconds)
    throw new RangeError('Sunset must be on or after Deprecation')
  headers.set('Sunset', sunset.headerValue)
  if (opts.link)
    headers.append('Link', `<${opts.link}>; rel="deprecation"`)
  headers.append('Link', `<${opts.successor}>; rel="successor-version"`)
}

export function setLegacyHeadersOnContext(c: Context, successor: string): void {
  const headers = new Headers()
  applyDeprecationHeaders(headers, { successor })
  headers.forEach((value, key) => {
    c.header(key, value, { append: key.toLowerCase() === 'link' })
  })
}

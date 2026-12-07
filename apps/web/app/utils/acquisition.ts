export interface AcquisitionTouch {
  capturedAt: number
  landingHost: string
  landingPath: string
  referrerHost: string
  utmSource: string
  utmMedium: string
  utmCampaign: string
}

export interface AcquisitionContext {
  version: 1
  firstTouch: AcquisitionTouch
  registerTouch: AcquisitionTouch
}

const ACQUISITION_MAX_BYTES = 4096

function hasControlChar(input: string): boolean {
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i)
    if (code <= 0x1F || (code >= 0x7F && code <= 0x9F))
      return true
  }
  return false
}

const FIRST_TOUCH_KEY = 'cook:acquisition:v1:first-touch'
const REGISTER_TOUCH_KEY = 'cook:acquisition:v1:register-touch'
const FIRST_TOUCH_TTL_MS = 30 * 24 * 60 * 60 * 1000
const UTM_RE = /^[\p{L}\p{N}\p{M} ._/-]*$/u
let fallback: AcquisitionContext | null = null
const pendingWrites = new Map<string, { previousValue: string | null | undefined, touch: AcquisitionTouch }>()

type AcquisitionBrowser = Pick<Window, 'location' | 'document' | 'localStorage' | 'sessionStorage'>

/** Called once at document entry, before auth can consume or redirect a callback. */
export function captureCookAcquisition(
  browser: AcquisitionBrowser | undefined = typeof window === 'undefined' ? undefined : window,
  now = Date.now(),
): AcquisitionContext | null {
  if (!browser)
    return null
  try {
    if (/^\/auth(?:\/|$)/.test(browser.location.pathname))
      return readCookAcquisition(browser, now)
    const query = new URLSearchParams(browser.location.search)
    const touch = readTouch({
      capturedAt: now,
      landingHost: browser.location.hostname,
      landingPath: browser.location.pathname,
      referrerHost: readReferrerHost(browser.document.referrer, browser.location.hostname),
      utmSource: readUtm(query.get('utm_source')),
      utmMedium: readUtm(query.get('utm_medium')),
      utmCampaign: readUtm(query.get('utm_campaign')),
    }, now)
    if (!touch)
      return null
    const firstRead = readStoredTouch(browser, 'localStorage', FIRST_TOUCH_KEY, now)
    const storedFirst = firstRead.accessible ? firstRead.touch : validFallbackTouch(fallback?.firstTouch, now)
    const firstTouch = storedFirst && storedFirst.capturedAt + FIRST_TOUCH_TTL_MS > now
      ? storedFirst
      : touch
    fallback = { version: 1, firstTouch, registerTouch: touch }
    writeStoredTouch(browser, 'localStorage', FIRST_TOUCH_KEY, firstTouch)
    writeStoredTouch(browser, 'sessionStorage', REGISTER_TOUCH_KEY, touch)
    return fallback
  }
  catch {
    return readCookAcquisition(browser, now)
  }
}

/** Read at auth start so both host and redirect paths use the same entry snapshot. */
export function readCookAcquisition(
  browser: AcquisitionBrowser | undefined = typeof window === 'undefined' ? undefined : window,
  now = Date.now(),
): AcquisitionContext | null {
  if (!browser)
    return null
  const registerRead = readStoredTouch(browser, 'sessionStorage', REGISTER_TOUCH_KEY, now)
  const registerTouch = registerRead.accessible ? registerRead.touch : validFallbackTouch(fallback?.registerTouch, now)
  if (!registerTouch) {
    // Readable deletion/corruption is authoritative; never resurrect an old campaign from memory.
    fallback = null
    return null
  }
  const firstRead = readStoredTouch(browser, 'localStorage', FIRST_TOUCH_KEY, now)
  const storedFirst = firstRead.accessible ? firstRead.touch : validFallbackTouch(fallback?.firstTouch, now)
  const firstTouch = storedFirst && storedFirst.capturedAt + FIRST_TOUCH_TTL_MS > now
    ? storedFirst
    : registerTouch
  fallback = sanitizeAcquisitionContext({ version: 1, firstTouch, registerTouch })
  return fallback
}

function readTouch(input: unknown, now: number): AcquisitionTouch | null {
  const touch = sanitizeAcquisitionContext({ version: 1, firstTouch: input, registerTouch: input })?.firstTouch
  return touch && touch.capturedAt <= now && touch.capturedAt + FIRST_TOUCH_TTL_MS > now ? touch : null
}

function validFallbackTouch(touch: AcquisitionTouch | undefined, now: number): AcquisitionTouch | null {
  return touch ? readTouch(touch, now) : null
}

function readStoredTouch(browser: AcquisitionBrowser, storage: 'localStorage' | 'sessionStorage', key: string, now: number) {
  let value: string | null
  try {
    value = browser[storage].getItem(key)
  }
  catch {
    return { accessible: false, touch: null }
  }
  const pending = pendingWrites.get(key)
  if (pending && value === pending.previousValue) {
    // Quota failures can leave the previous campaign readable. Prefer the new
    // document's unpersisted touch while that exact previous value is unchanged.
    const touch = readTouch(pending.touch, now)
    if (!touch)
      pendingWrites.delete(key)
    return { accessible: true, touch }
  }
  pendingWrites.delete(key)
  try {
    return { accessible: true, touch: value ? readTouch(JSON.parse(value), now) : null }
  }
  catch {
    return { accessible: true, touch: null }
  }
}

function writeStoredTouch(browser: AcquisitionBrowser, storage: 'localStorage' | 'sessionStorage', key: string, touch: AcquisitionTouch) {
  let previousValue: string | null | undefined
  try {
    previousValue = browser[storage].getItem(key)
  }
  catch {
    // The fallback is validated separately when storage access is denied.
  }
  try {
    browser[storage].setItem(key, JSON.stringify(touch))
    pendingWrites.delete(key)
  }
  catch {
    // Storage restrictions affect attribution only; auth must remain usable.
    pendingWrites.set(key, { previousValue, touch })
  }
}

function readReferrerHost(input: string, landingHost: string): string {
  try {
    const url = new URL(input)
    const host = url.hostname.replace(/\.$/, '')
    const internal = host === landingHost || host === 'yunle.fun'
      || host.endsWith('.yunle.fun') || host === 'cook.yunyoujun.cn'
    return (url.protocol === 'https:' || url.protocol === 'http:')
      && !url.username && !url.password && !internal
      ? host
      : ''
  }
  catch {
    return ''
  }
}

function readUtm(input: string | null): string {
  const value = input?.trim() ?? ''
  return value.length <= 120 && UTM_RE.test(value) ? value : ''
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return input !== null && typeof input === 'object' && !Array.isArray(input)
}

function sanitizeHost(input: unknown, allowEmpty: boolean): string | null {
  if (typeof input !== 'string' || input.length > 253 || hasControlChar(input))
    return null
  if (input === '')
    return allowEmpty ? '' : null
  const host = input.toLowerCase()
  if (!/^[a-z0-9.-]+$/.test(host) || host.startsWith('.') || host.endsWith('.') || host.split('.').some(label => !label || label.length > 63 || label.startsWith('-') || label.endsWith('-')))
    return null
  return new URL(`https://${host}`).hostname === host ? host : null
}

function sanitizePath(input: unknown): string | null {
  if (typeof input !== 'string' || hasControlChar(input) || /%0[0-9a-f]|%1[0-9a-f]|%7f/i.test(input) || !input.startsWith('/') || input.startsWith('//') || input.includes('\\'))
    return null
  return input.split(/[?#]/, 1)[0]!.slice(0, 256)
}

function sanitizeUtm(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 120 || hasControlChar(input) || !UTM_RE.test(input))
    return null
  return input.trim()
}

function sanitizeTouch(input: unknown): AcquisitionTouch | null {
  if (!isRecord(input) || !Number.isSafeInteger(input.capturedAt) || Number(input.capturedAt) <= 0)
    return null
  const landingHost = sanitizeHost(input.landingHost, false)
  const referrerHost = sanitizeHost(input.referrerHost, true)
  const landingPath = sanitizePath(input.landingPath)
  const utmSource = sanitizeUtm(input.utmSource)
  const utmMedium = sanitizeUtm(input.utmMedium)
  const utmCampaign = sanitizeUtm(input.utmCampaign)
  if (landingHost === null || referrerHost === null || landingPath === null || utmSource === null || utmMedium === null || utmCampaign === null)
    return null
  return {
    capturedAt: Number(input.capturedAt),
    landingHost,
    landingPath,
    referrerHost,
    utmSource,
    utmMedium,
    utmCampaign,
  }
}

export function sanitizeAcquisitionContext(input: unknown): AcquisitionContext | null {
  try {
    if (!isRecord(input) || input.version !== 1)
      return null
    const firstTouch = sanitizeTouch(input.firstTouch)
    const registerTouch = sanitizeTouch(input.registerTouch)
    if (!firstTouch || !registerTouch)
      return null
    const context: AcquisitionContext = { version: 1, firstTouch, registerTouch }
    return new TextEncoder().encode(JSON.stringify(context)).byteLength <= ACQUISITION_MAX_BYTES ? context : null
  }
  catch {
    return null
  }
}

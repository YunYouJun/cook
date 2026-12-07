interface AuthInitializationScheduler {
  setTimeout: (callback: () => void, delay: number) => number
  clearTimeout: (id: number) => void
  requestAnimationFrame?: (callback: () => void) => number
  cancelAnimationFrame?: (id: number) => void
  requestIdleCallback?: (callback: () => void, options: { timeout: number }) => number
  cancelIdleCallback?: (id: number) => void
}

interface AuthInitializationOptions {
  href: string
  initialize: () => void
  onReady: (callback: () => void) => void
  scheduler: AuthInitializationScheduler
}

export function isAuthCallbackUrl(href: string) {
  return new URL(href, 'https://cook.invalid').pathname.replace(/\/+$/, '') === '/auth/callback'
}

export function isNativeAuthCallbackUrl(href: string) {
  const url = new URL(href, 'https://cook.invalid')
  const pathname = url.pathname.replace(/\/+$/, '')
  if (pathname === '/auth/native-callback')
    return true
  return pathname === '/auth/callback' && url.searchParams.get('platform') === 'native'
}

export function nativeReturnUrl(href: string): string | undefined {
  if (!href || href.length >= 4200 || /\s/.test(href) || href.trim() !== href)
    return

  const legacyPrefix = 'https://cook.yunyoujun.cn/auth/callback?platform=native#'
  if (href.startsWith(legacyPrefix)) {
    if (href.length >= legacyPrefix.length + 4096)
      return
    const fragment = href.slice(legacyPrefix.length)
    if (/^cook_handoff=[\w-]{43}\.[\w-]{43}$/.test(fragment)
      || /^ylf_sso=[\w-]+$/.test(fragment)) {
      return href
    }
    return
  }

  let parsed: URL
  try {
    parsed = new URL(href)
  }
  catch {
    return
  }
  if (parsed.origin !== 'https://cook.yunyoujun.cn'
    || parsed.username || parsed.password
    || parsed.pathname !== '/auth/native-callback') {
    return
  }
  if (parsed.hash) {
    if (parsed.search)
      return
    const fragment = parsed.hash.slice(1)
    if (/^cook_handoff=[\w-]{43}\.[\w-]{43}$/.test(fragment) && fragment.length < 4096)
      return href
    return
  }
  if (parsed.searchParams.has('code') || parsed.searchParams.has('error'))
    return href
}

/** Leave the first paint to the recipe UI; authorization callbacks stay immediate. */
export function scheduleAuthInitialization(options: AuthInitializationOptions) {
  const { initialize, onReady, scheduler } = options
  if (new URL(options.href, 'https://cook.invalid').pathname.replace(/\/+$/, '') === '/auth/native-callback')
    return () => {}
  if (isAuthCallbackUrl(options.href)) {
    initialize()
    return () => {}
  }

  let finished = false
  let timer: number | undefined
  let frame: number | undefined
  let idle: number | undefined

  function cancel() {
    finished = true
    if (timer !== undefined)
      scheduler.clearTimeout(timer)
    if (frame !== undefined)
      scheduler.cancelAnimationFrame?.(frame)
    if (idle !== undefined)
      scheduler.cancelIdleCallback?.(idle)
  }

  function run() {
    if (finished)
      return
    cancel()
    initialize()
  }

  // Nuxt readiness also waits for idle time, so start the fallback outside it.
  timer = scheduler.setTimeout(run, 2000)
  onReady(() => {
    if (finished)
      return
    frame = scheduler.requestAnimationFrame?.(() => {
      if (finished)
        return
      frame = scheduler.requestAnimationFrame?.(() => {
        if (finished)
          return
        if (scheduler.requestIdleCallback)
          idle = scheduler.requestIdleCallback(run, { timeout: 1000 })
        else
          run()
      })
    })
  })

  return cancel
}

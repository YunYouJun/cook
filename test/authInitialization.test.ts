import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isAuthCallbackUrl, nativeReturnUrl, scheduleAuthInitialization } from '../apps/web/app/utils/authInitialization'

describe('auth callback path recognition', () => {
  it.each([
    '/auth/callback',
    '/auth/callback/',
    '/auth/callback/?platform=native#sso-result=native-result',
    'https://cook.yunyoujun.cn/auth/callback?code=callback-code',
  ])('recognizes callback URLs and router paths alike: %s', (path) => {
    expect(isAuthCallbackUrl(path)).toBe(true)
  })

  it.each(['/home', '/auth/callback-other', '/auth/callback/other', '/auth/native-callback'])('keeps other paths deferred from web SDK callback init: %s', (path) => {
    expect(isAuthCallbackUrl(path)).toBe(false)
  })
})

describe('native callback copy fallback', () => {
  const callback = 'https://cook.yunyoujun.cn/auth/callback?platform=native'
  const nativeCallback = 'https://cook.yunyoujun.cn/auth/native-callback'
  const handoff = `cook_handoff=${'a'.repeat(43)}.${'b'.repeat(43)}`

  it('accepts dedicated native-callback OAuth queries and legacy handoff fragments', () => {
    expect(nativeReturnUrl(`${nativeCallback}?code=c1&state=s1`)).toBe(`${nativeCallback}?code=c1&state=s1`)
    expect(nativeReturnUrl(`${nativeCallback}?error=access_denied&state=s1`)).toBe(`${nativeCallback}?error=access_denied&state=s1`)
    expect(nativeReturnUrl(`${nativeCallback}#${handoff}`)).toBe(`${nativeCallback}#${handoff}`)
    for (const fragment of [handoff, 'ylf_sso=example_base64url-42']) {
      expect(nativeReturnUrl(`${callback}#${fragment}`)).toBe(`${callback}#${fragment}`)
    }
  })

  it('requires the exact registered origin and callback and rejects malformed or oversized values', () => {
    for (const href of [
      `${nativeCallback.replace('cook.yunyoujun.cn', 'cook.yunle.fun')}?code=c1&state=s1`,
      `${nativeCallback}?state=only-state`,
      `${nativeCallback}?code=c1#fragment`,
      `${callback.replace('cook.yunyoujun.cn', 'cook.yunle.fun')}#${handoff}`,
      `${callback}&next=/my#${handoff}`,
      `${callback}#${handoff}.extra`,
      `${callback}#${handoff}\n`,
      `${callback}#ylf_sso=${'a'.repeat(4096)}`,
      `${callback}#sso-result=web-only`,
    ]) {
      expect(nativeReturnUrl(href)).toBeUndefined()
    }
  })
})

function createScheduler() {
  const frames: (() => void)[] = []
  const idle: (() => void)[] = []
  let ready = () => {}
  return {
    ready: () => ready(),
    frames,
    idle,
    options: {
      href: 'https://cook.yunyoujun.cn/home',
      initialize: vi.fn(),
      onReady: (callback: () => void) => { ready = callback },
      scheduler: {
        setTimeout: (callback: () => void, delay: number) => window.setTimeout(callback, delay),
        clearTimeout: (id: number) => window.clearTimeout(id),
        requestAnimationFrame: vi.fn((callback: () => void) => frames.push(callback)),
        cancelAnimationFrame: vi.fn(),
        requestIdleCallback: vi.fn((callback: () => void) => idle.push(callback)),
        cancelIdleCallback: vi.fn(),
      },
    },
  }
}

describe('deferred auth initialization', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('leaves two rendering frames before starting work in an idle callback', () => {
    const scheduled = createScheduler()
    scheduleAuthInitialization(scheduled.options)
    expect(scheduled.frames).toHaveLength(0)

    scheduled.ready()
    scheduled.frames.shift()!()
    expect(scheduled.options.initialize).not.toHaveBeenCalled()
    expect(scheduled.idle).toHaveLength(0)

    scheduled.frames.shift()!()
    expect(scheduled.options.initialize).not.toHaveBeenCalled()
    scheduled.idle.shift()!()
    expect(scheduled.options.initialize).toHaveBeenCalledOnce()

    vi.runAllTimers()
    expect(scheduled.options.initialize).toHaveBeenCalledOnce()
  })

  it('restores identity within two seconds when a hidden page suspends rendering', () => {
    const scheduled = createScheduler()
    scheduleAuthInitialization(scheduled.options)
    scheduled.ready()

    vi.advanceTimersByTime(1999)
    expect(scheduled.options.initialize).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(scheduled.options.initialize).toHaveBeenCalledOnce()

    scheduled.frames.shift()!()
    expect(scheduled.idle).toHaveLength(0)
    expect(scheduled.options.initialize).toHaveBeenCalledOnce()
  })

  it('has a fallback even when Nuxt readiness itself is waiting for an idle period', () => {
    const scheduled = createScheduler()
    scheduleAuthInitialization(scheduled.options)

    vi.advanceTimersByTime(2000)
    expect(scheduled.options.initialize).toHaveBeenCalledOnce()

    scheduled.ready()
    expect(scheduled.frames).toHaveLength(0)
    expect(scheduled.options.initialize).toHaveBeenCalledOnce()
  })

  it('does not require requestIdleCallback support', () => {
    const scheduled = createScheduler()
    scheduleAuthInitialization({
      ...scheduled.options,
      scheduler: { ...scheduled.options.scheduler, requestIdleCallback: undefined },
    })
    scheduled.ready()
    scheduled.frames.shift()!()
    expect(scheduled.options.initialize).not.toHaveBeenCalled()
    scheduled.frames.shift()!()
    expect(scheduled.options.initialize).toHaveBeenCalledOnce()
    vi.runAllTimers()
    expect(scheduled.options.initialize).toHaveBeenCalledOnce()
  })

  it('falls back to a timer if animation frames are unavailable', () => {
    const scheduled = createScheduler()
    scheduleAuthInitialization({
      ...scheduled.options,
      scheduler: { ...scheduled.options.scheduler, requestAnimationFrame: undefined },
    })
    scheduled.ready()
    vi.runAllTimers()
    expect(scheduled.options.initialize).toHaveBeenCalledOnce()
  })

  it('cancels queued work without leaving an idle or fallback duplicate', () => {
    const scheduled = createScheduler()
    const cancel = scheduleAuthInitialization(scheduled.options)
    scheduled.ready()
    scheduled.frames.shift()!()
    scheduled.frames.shift()!()
    cancel()

    scheduled.idle.shift()!()
    vi.runAllTimers()
    expect(scheduled.options.initialize).not.toHaveBeenCalled()
    expect(scheduled.options.scheduler.cancelIdleCallback).toHaveBeenCalledOnce()
  })
})

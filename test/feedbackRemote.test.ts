import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFeedbackRemote } from '../apps/web/app/adapters/feedback'
import { useRecipeFeedback } from '../apps/web/app/composables/useRecipeFeedback'
import * as feedbackRouting from '../apps/web/app/utils/feedbackContext'

const receipt = { id: 'private-test', productId: 'cook', status: 'received', createdAt: '2026-10-23T00:00:00.000Z' }

describe('private app feedback transport', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each(['production', 'test'] as const)('posts signed-in %s feedback over HTTP', async (environment) => {
    vi.spyOn(feedbackRouting, 'feedbackEnvironment').mockReturnValue(environment)
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { feedbackVersion: '2.0.1', feedbackBuild: '', feedbackRecipeVersion: '' } }))
    const callFunction = vi.fn()
    vi.stubGlobal('useYunlefunAuth', () => ({ isAuthenticated: { value: true }, initialize: vi.fn(), callFunction }))
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true, receipt }))
    vi.stubGlobal('fetch', fetcher)
    const input = { category: 'bug' as const, note: 'test feedback', submissionId: 'same-key-123' }

    await expect(useRecipeFeedback().sendFeedback(input)).resolves.toEqual(receipt)
    const [url, request] = fetcher.mock.calls[0]!
    expect(url).toBe(environment === 'test' ? 'https://api.yunle.fun/cook-feedback-test' : 'https://api.yunle.fun/cook-feedback')
    expect(request?.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(String(request?.body))).toEqual({
      ...input,
      action: 'feedback',
      platform: 'web',
      deviceId: expect.stringMatching(/^[\w-]{16,64}$/),
      environment,
      context: expect.objectContaining({ entryPoint: 'app-feedback' }),
      version: '2.0.1',
    })
    expect(callFunction).not.toHaveBeenCalled()
  })

  it('retains private return links only for the exact Support ticket', async () => {
    const run = (ticketUrl: string) => createFeedbackRemote('device-test-12345', undefined, async () => Response.json({ ok: true, receipt: { ...receipt, ticketId: 'ticket-one', ticketUrl } })).feedback({ category: 'bug', note: 'test feedback' })
    const safe = 'https://support.yunle.fun/tickets/ticket-one#access=private-token'
    expect((await run(safe)).ticketUrl).toBe(safe)
    for (const url of ['https://evil.example/tickets/ticket-one', 'https://support.yunle.fun/tickets/other', 'https://user@support.yunle.fun/tickets/ticket-one', 'javascript:alert(1)', 'https://support.yunle.fun/tickets/ticket-one?token=private']) {
      const result = await run(url)
      expect(result.id).toBe(receipt.id)
      expect(result.ticketUrl).toBeUndefined()
    }
  })
  it('submits signed-out feedback to the existing HTTP entry without browser credentials', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ ok: true, receipt })))
    const remote = createFeedbackRemote('device-test-12345', undefined, fetcher)
    await expect(remote.feedback({ category: 'idea', note: 'test feedback', submissionId: 'same-key-123' })).resolves.toEqual(receipt)
    expect(fetcher).toHaveBeenCalledWith('https://api.yunle.fun/cook-feedback', expect.objectContaining({ credentials: 'omit', redirect: 'error', method: 'POST' }))
    expect(JSON.parse(String(fetcher.mock.calls[0]![1]!.body))).toEqual({ action: 'feedback', platform: 'web', category: 'idea', note: 'test feedback', submissionId: 'same-key-123', deviceId: 'device-test-12345' })
  })

  it('preserves rate-limit errors instead of claiming submission succeeded', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ ok: false, code: 'RATE_LIMITED' }), { status: 429 }))
    const remote = createFeedbackRemote('device-test-12345', undefined, fetcher)
    await expect(remote.feedback({ category: 'bug', note: 'retry me' })).rejects.toMatchObject({ code: 'RATE_LIMITED' })
  })

  it.each([undefined, { ...receipt, status: ['received'] }])('rejects missing or malformed receipts: %j', async (value) => {
    const remote = createFeedbackRemote('device-test-12345', undefined, async () => Response.json({ ok: true, receipt: value }))
    await expect(remote.feedback({ category: 'other', note: 'test feedback' })).rejects.toMatchObject({ code: 'INVALID_RECEIPT' })
  })
})

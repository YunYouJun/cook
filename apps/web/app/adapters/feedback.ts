import type { FeedbackContext, FeedbackEnvironment } from '~/utils/feedbackContext'

export type FeedbackKind = 'video' | 'text' | 'stuff' | 'info' | 'other'
export type LinkIssue = '' | 'unavailable' | 'loading' | 'login' | 'wrong-content' | 'other'

export interface RecipeReport {
  recipeId: number
  recipeName: string
  kind: FeedbackKind
  note?: string
  linkIssue?: LinkIssue
  /** Recipe sources at submission time; older clients may omit them. */
  sourceBv?: string
  sourceLink?: string
}

export interface SearchSignal {
  type: 'empty' | 'open'
  stuff: string[]
  tool?: string
  mode?: string
  recipeId?: number
  rank?: number
}

export type AppFeedbackCategory = 'bug' | 'idea' | 'recipe' | 'other'

/** Feedback about the app itself, not one recipe. */
export interface FeedbackReceipt {
  id: string
  productId: 'cook'
  status: 'received' | 'reviewing' | 'resolved'
  createdAt: string
  ticketId?: string
  ticketUrl?: string
}

export class FeedbackError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = 'FeedbackError'
  }
}

export interface AppFeedback {
  category: AppFeedbackCategory
  note: string
  contact?: string
  submissionId?: string
}

interface FunctionResult {
  code?: string
  ok?: boolean
  receipt?: unknown
}

/** The public feedback endpoint identifies all Web submissions by device ID. */
async function postFeedbackHttp(data: Record<string, unknown>, fetcher: typeof fetch): Promise<unknown> {
  const path = data.environment === 'test' ? '/v1/cook/feedback/test' : '/v1/cook/feedback'
  const response = await fetcher(`https://api.yunle.fun${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify(data),
  })
  const result: unknown = await response.json()
  if (!response.ok && (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== false))
    throw new FeedbackError('UNAVAILABLE')
  return result
}

export function createFeedbackRemote(deviceId: string, metadata?: { environment: FeedbackEnvironment, version: string, context: FeedbackContext }, fetcher: typeof fetch = fetch) {
  async function call(data: Record<string, unknown>): Promise<FunctionResult> {
    const result = await postFeedbackHttp({ ...data, ...metadata, deviceId }, fetcher) as FunctionResult | null
    if (!result || result.ok !== true)
      throw new FeedbackError(result?.code ?? 'UNKNOWN_ERROR')
    return result
  }

  return {
    report: (report: RecipeReport) => call({ action: 'report', platform: 'web', ...report }),
    signal: (signal: SearchSignal) => call({ action: 'signal', platform: 'web', ...signal }),
    feedback: async (feedback: AppFeedback): Promise<FeedbackReceipt> => {
      const result = await call({ action: 'feedback', platform: 'web', ...feedback })
      const receipt = result.receipt
      if (!receipt || typeof receipt !== 'object')
        throw new FeedbackError('INVALID_RECEIPT')
      const value = receipt as Record<string, unknown>
      if (typeof value.id !== 'string' || value.productId !== 'cook' || typeof value.createdAt !== 'string' || (value.status !== 'received' && value.status !== 'reviewing' && value.status !== 'resolved'))
        throw new FeedbackError('INVALID_RECEIPT')
      let ticketUrl: string | undefined
      if (typeof value.ticketId === 'string' && typeof value.ticketUrl === 'string') {
        try {
          const url = new URL(value.ticketUrl)
          if (url.origin === 'https://support.yunle.fun' && /^[\w-]{1,128}$/.test(value.ticketId) && url.pathname === `/tickets/${value.ticketId}` && !url.username && !url.password && !url.search)
            ticketUrl = url.toString()
        }
        catch { /* Preserve the valid submission receipt without opening an unsafe URL. */ }
      }
      return { id: value.id, productId: 'cook', createdAt: value.createdAt, status: value.status as FeedbackReceipt['status'], ...(ticketUrl ? { ticketId: String(value.ticketId), ticketUrl } : {}) }
    },
  }
}

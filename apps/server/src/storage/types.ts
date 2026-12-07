export type FeedbackEnvironment = 'production' | 'test'

export type QuotaTable = 'ai_quota' | 'fridge_vision_quota'

export type UserDataMergeOutcome = { ok: true, document: Record<string, unknown>, updatedAt: number } | { ok: false, code: 'INVALID_REMOTE' | 'DOCUMENT_LIMIT' }

export interface QuotaReservationInput {
  uid: string
  now: number
  quotaSalt: string
  userDailyLimit: number
  userMinuteLimit?: number
  dailyRequestBudget: number
}

export class QuotaLimitError extends Error {
  constructor(readonly code: 'RATE_LIMITED' | 'BUDGET_EXHAUSTED' | 'SERVICE_UNAVAILABLE') {
    super(code)
    this.name = 'QuotaLimitError'
  }
}

export interface CookServerStore {
  ping: () => Promise<void>
  getUserData: (uid: string) => Promise<Record<string, unknown> | null>
  mergeUserData: (
    uid: string,
    incoming: Record<string, unknown>,
    now: number,
    merge: (previous: Record<string, unknown> | null, incoming: Record<string, unknown>, now: number) => UserDataMergeOutcome,
  ) => Promise<UserDataMergeOutcome>
  takeFeedbackQuota: (environment: FeedbackEnvironment, id: string, day: string, dailyLimit: number) => Promise<boolean>
  saveRecipeReport: (environment: FeedbackEnvironment, id: string, payload: Record<string, unknown>, now: number) => Promise<void>
  upsertSearchSignal: (
    environment: FeedbackEnvironment,
    id: string,
    createPayload: Record<string, unknown>,
    increment: { rank: number, day: string, version: string },
    now: number,
  ) => Promise<void>
  saveAppFeedback: (environment: FeedbackEnvironment, id: string, payload: Record<string, unknown>, now: number) => Promise<void>
  exportFeedback: (
    environment: FeedbackEnvironment,
    since: number,
  ) => Promise<{
    feedback: Record<string, unknown>[]
    signals: Record<string, unknown>[]
    appFeedback: Record<string, unknown>[]
  }>
  reserveQuota: (table: QuotaTable, input: QuotaReservationInput) => Promise<void>
  cleanupExpiredQuota: (table: QuotaTable, now: number) => Promise<void>
}

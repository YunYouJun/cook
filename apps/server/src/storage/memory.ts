import type {
  CookServerStore,
  FeedbackEnvironment,
  QuotaReservationInput,
  QuotaTable,
} from './types.js'
import { createHash, createHmac } from 'node:crypto'
import { QuotaLimitError } from './types.js'

function cloneJson<T>(value: T): T {
  return structuredClone(value)
}

interface QuotaRow {
  scope: string
  window: string | number
  count: number
  expiresAt: number
}

export function createMemoryCookStore(): CookServerStore {
  const userData = new Map<string, Record<string, unknown>>()
  const userDataLocks = new Map<string, Promise<unknown>>()
  const feedbackRows = new Map<string, Map<string, Record<string, unknown>>>()
  const signalRows = new Map<string, Map<string, Record<string, unknown>>>()
  const appFeedbackRows = new Map<string, Map<string, Record<string, unknown>>>()
  const feedbackQuota = new Map<string, { day: string, count: number }>()
  const quotaTables: Record<QuotaTable, Map<string, QuotaRow>> = {
    ai_quota: new Map(),
    fridge_vision_quota: new Map(),
  }

  function bucket(map: Map<string, Map<string, Record<string, unknown>>>, env: FeedbackEnvironment) {
    let inner = map.get(env)
    if (!inner) {
      inner = new Map()
      map.set(env, inner)
    }
    return inner
  }

  return {
    async ping() {},

    async getUserData(uid) {
      const existing = userData.get(uid)
      return existing ? cloneJson(existing) : null
    },

    async mergeUserData(uid, incoming, now, merge) {
      const previousLock = userDataLocks.get(uid) ?? Promise.resolve()
      const task = previousLock.then(async () => {
        const current = userData.get(uid) ?? null
        const outcome = merge(current ? cloneJson(current) : null, cloneJson(incoming), now)
        if (outcome.ok)
          userData.set(uid, cloneJson(outcome.document))
        return outcome
      })
      userDataLocks.set(uid, task.catch(() => undefined))
      return task
    },

    async takeFeedbackQuota(environment, id, day, dailyLimit) {
      const key = `${environment}:${id}`
      const existing = feedbackQuota.get(key)
      const count = existing && existing.day === day ? existing.count + 1 : 1
      feedbackQuota.set(key, { day, count })
      return count <= dailyLimit
    },

    async saveRecipeReport(environment, id, payload) {
      bucket(feedbackRows, environment).set(id, cloneJson(payload))
    },

    async upsertSearchSignal(environment, id, createPayload, increment) {
      const store = bucket(signalRows, environment)
      const existing = store.get(id)
      if (!existing) {
        store.set(id, cloneJson(createPayload))
        return
      }
      store.set(id, {
        ...existing,
        count: Number(existing.count ?? 0) + 1,
        rankSum: Number(existing.rankSum ?? 0) + increment.rank,
        lastDay: increment.day,
        lastVersion: increment.version,
      })
    },

    async saveAppFeedback(environment, id, payload) {
      bucket(appFeedbackRows, environment).set(id, cloneJson(payload))
    },

    async exportFeedback(environment, since) {
      const after = Number.isFinite(since) && since > 0 ? since : 0
      const project = (rows: Iterable<Record<string, unknown>>, filterByCreatedAt: boolean) => {
        const items: Record<string, unknown>[] = []
        for (const row of rows) {
          if (filterByCreatedAt && after && Number(row.createdAt ?? 0) <= after)
            continue
          const { uid, ...rest } = row
          items.push({ ...cloneJson(rest), signedIn: Boolean(uid) })
        }
        return items
      }
      return {
        feedback: project(bucket(feedbackRows, environment).values(), true),
        signals: project(bucket(signalRows, environment).values(), false),
        appFeedback: project(bucket(appFeedbackRows, environment).values(), true),
      }
    },

    async reserveQuota(table: QuotaTable, input: QuotaReservationInput) {
      if (typeof input.uid !== 'string' || !input.uid || !Number.isSafeInteger(input.now) || input.now < 0
        || typeof input.quotaSalt !== 'string' || input.quotaSalt.length < 32
        || ![input.userDailyLimit, input.dailyRequestBudget].every(v => Number.isSafeInteger(v) && v > 0)
        || (input.userMinuteLimit !== undefined && (!Number.isSafeInteger(input.userMinuteLimit) || input.userMinuteLimit <= 0))) {
        throw new QuotaLimitError('SERVICE_UNAVAILABLE')
      }
      const day = new Date(input.now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
      const minute = Math.floor(input.now / 60_000)
      const subject = createHmac('sha256', input.quotaSalt).update(input.uid).digest('hex')
      const counters: Array<{ id: string, scope: string, window: string | number, limit: number, code: 'RATE_LIMITED' | 'BUDGET_EXHAUSTED', expiresAt: number }> = [
        { id: `global:${day}`, scope: 'global-day', window: day, limit: input.dailyRequestBudget, code: 'BUDGET_EXHAUSTED', expiresAt: input.now + 3 * 86_400_000 },
        { id: `day:${subject}:${day}`, scope: 'user-day', window: day, limit: input.userDailyLimit, code: 'RATE_LIMITED', expiresAt: input.now + 3 * 86_400_000 },
      ]
      if (input.userMinuteLimit !== undefined) {
        counters.push({
          id: `minute:${subject}:${minute}`,
          scope: 'user-minute',
          window: minute,
          limit: input.userMinuteLimit,
          code: 'RATE_LIMITED',
          expiresAt: input.now + 2 * 60_000,
        })
      }

      const map = quotaTables[table]
      const writes: Array<{ key: string, next: QuotaRow }> = []
      for (const counter of counters) {
        const key = createHash('sha256').update(counter.id).digest('hex')
        const existing = map.get(key)
        if (existing && (existing.scope !== counter.scope || existing.window !== counter.window || !Number.isSafeInteger(existing.count) || existing.count < 0))
          throw new QuotaLimitError('SERVICE_UNAVAILABLE')
        const count = existing?.count ?? 0
        if (count >= counter.limit)
          throw new QuotaLimitError(counter.code)
        writes.push({ key, next: { scope: counter.scope, window: counter.window, count: count + 1, expiresAt: counter.expiresAt } })
      }
      for (const item of writes)
        map.set(item.key, item.next)
    },

    async cleanupExpiredQuota(table: QuotaTable, now: number) {
      const map = quotaTables[table]
      for (const [key, row] of map.entries()) {
        if (row.expiresAt < now)
          map.delete(key)
      }
    },
  }
}

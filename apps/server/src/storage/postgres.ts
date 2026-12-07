import type pg from 'pg'
import type {
  CookServerStore,
  FeedbackEnvironment,
  QuotaReservationInput,
  QuotaTable,
  UserDataMergeOutcome,
} from './types.js'
import { createHash, createHmac } from 'node:crypto'
import { QuotaLimitError } from './types.js'

const EXPORT_PAGE = 1000
const USER_DATA_COLLECTION = 'cook_user_data'

function feedbackCollection(
  base: 'cook_recipe_feedback' | 'cook_search_signals' | 'cook_app_feedback' | 'cook_feedback_quota',
  environment: FeedbackEnvironment,
): string {
  return environment === 'test' ? `${base}_test` : base
}

function quotaCollection(table: QuotaTable): string {
  return table === 'fridge_vision_quota' ? 'cook_fridge_vision_quota' : 'cook_ai_quota'
}

async function runInTransaction<T>(pool: pg.Pool, run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await run(client)
    await client.query('COMMIT')
    return result
  }
  catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  }
  finally {
    client.release()
  }
}

export function createPostgresCookStore(pool: pg.Pool): CookServerStore {
  return {
    async ping() {
      await pool.query('SELECT 1')
    },

    async getUserData(uid) {
      const res = await pool.query<{ doc: Record<string, unknown> }>(
        'SELECT doc FROM cook.documents WHERE collection = $1 AND id = $2',
        [USER_DATA_COLLECTION, uid],
      )
      return res.rows[0]?.doc ?? null
    },

    async mergeUserData(uid, incoming, now, merge) {
      return runInTransaction(pool, async (client) => {
        const res = await client.query<{ doc: Record<string, unknown> }>(
          'SELECT doc FROM cook.documents WHERE collection = $1 AND id = $2 FOR UPDATE',
          [USER_DATA_COLLECTION, uid],
        )
        const outcome: UserDataMergeOutcome = merge(res.rows[0]?.doc ?? null, incoming, now)
        if (!outcome.ok)
          return outcome
        await client.query(
          `INSERT INTO cook.documents (collection, id, doc, updated_at)
           VALUES ($1, $2, $3::jsonb, NOW())
           ON CONFLICT (collection, id) DO UPDATE SET doc = EXCLUDED.doc, updated_at = NOW()`,
          [USER_DATA_COLLECTION, uid, JSON.stringify(outcome.document)],
        )
        return outcome
      })
    },

    async takeFeedbackQuota(environment, id, day, dailyLimit) {
      const collection = feedbackCollection('cook_feedback_quota', environment)
      const docId = createHash('sha256').update(`${id}|${day}`).digest('hex').slice(0, 32)
      const res = await pool.query<{ count: number }>(
        `INSERT INTO cook.documents (collection, id, doc, updated_at)
         VALUES ($1, $2, jsonb_build_object('count', 1, 'day', $3::text), NOW())
         ON CONFLICT (collection, id) DO UPDATE SET
           doc = CASE
             WHEN cook.documents.doc->>'day' = $3::text
               THEN jsonb_build_object('count', COALESCE((cook.documents.doc->>'count')::integer, 0) + 1, 'day', $3::text)
             ELSE jsonb_build_object('count', 1, 'day', $3::text)
           END,
           updated_at = NOW()
         RETURNING (doc->>'count')::integer AS count`,
        [collection, docId, day],
      )
      return (res.rows[0]?.count ?? 0) <= dailyLimit
    },

    async saveRecipeReport(environment, id, payload) {
      await pool.query(
        `INSERT INTO cook.documents (collection, id, doc, updated_at)
         VALUES ($1, $2, $3::jsonb, NOW())
         ON CONFLICT (collection, id) DO UPDATE SET doc = EXCLUDED.doc, updated_at = NOW()`,
        [feedbackCollection('cook_recipe_feedback', environment), id, JSON.stringify(payload)],
      )
    },

    async upsertSearchSignal(environment, id, createPayload, increment) {
      await pool.query(
        `INSERT INTO cook.documents (collection, id, doc, updated_at)
         VALUES ($1, $2, $3::jsonb, NOW())
         ON CONFLICT (collection, id) DO UPDATE SET
           doc = cook.documents.doc || jsonb_build_object(
             'count', COALESCE((cook.documents.doc->>'count')::integer, 0) + 1,
             'rankSum', COALESCE((cook.documents.doc->>'rankSum')::integer, 0) + $4::integer,
             'lastDay', $5::text,
             'lastVersion', $6::text
           ),
           updated_at = NOW()`,
        [
          feedbackCollection('cook_search_signals', environment),
          id,
          JSON.stringify(createPayload),
          increment.rank,
          increment.day,
          increment.version,
        ],
      )
    },

    async saveAppFeedback(environment, id, payload) {
      await pool.query(
        `INSERT INTO cook.documents (collection, id, doc, updated_at)
         VALUES ($1, $2, $3::jsonb, NOW())
         ON CONFLICT (collection, id) DO UPDATE SET doc = EXCLUDED.doc, updated_at = NOW()`,
        [feedbackCollection('cook_app_feedback', environment), id, JSON.stringify(payload)],
      )
    },

    async exportFeedback(environment: FeedbackEnvironment, since: number) {
      const after = Number.isFinite(since) && since > 0 ? since : 0
      const project = (rows: { doc: Record<string, unknown> }[]) =>
        rows.map((row) => {
          const { uid, ...rest } = row.doc
          return { ...rest, signedIn: Boolean(uid) }
        })

      const readCollection = async (base: 'cook_recipe_feedback' | 'cook_app_feedback') => {
        const collection = feedbackCollection(base, environment)
        const res = after > 0
          ? await pool.query<{ doc: Record<string, unknown> }>(
              `SELECT doc FROM cook.documents
               WHERE collection = $1 AND COALESCE((doc->>'createdAt')::bigint, 0) > $2
               ORDER BY COALESCE((doc->>'createdAt')::bigint, 0) ASC LIMIT $3`,
              [collection, after, EXPORT_PAGE * 20],
            )
          : await pool.query<{ doc: Record<string, unknown> }>(
              `SELECT doc FROM cook.documents
               WHERE collection = $1
               ORDER BY COALESCE((doc->>'createdAt')::bigint, 0) ASC LIMIT $2`,
              [collection, EXPORT_PAGE * 20],
            )
        return project(res.rows)
      }

      const signalRes = await pool.query<{ doc: Record<string, unknown> }>(
        'SELECT doc FROM cook.documents WHERE collection = $1 ORDER BY updated_at DESC LIMIT $2',
        [feedbackCollection('cook_search_signals', environment), EXPORT_PAGE * 20],
      )
      return {
        feedback: await readCollection('cook_recipe_feedback'),
        signals: project(signalRes.rows),
        appFeedback: await readCollection('cook_app_feedback'),
      }
    },

    async reserveQuota(table: QuotaTable, input: QuotaReservationInput) {
      if (typeof input.uid !== 'string' || !input.uid || !Number.isSafeInteger(input.now) || input.now < 0
        || typeof input.quotaSalt !== 'string' || input.quotaSalt.length < 32
        || ![input.userDailyLimit, input.dailyRequestBudget].every(v => Number.isSafeInteger(v) && v > 0)
        || (input.userMinuteLimit !== undefined && (!Number.isSafeInteger(input.userMinuteLimit) || input.userMinuteLimit <= 0))) {
        throw new QuotaLimitError('SERVICE_UNAVAILABLE')
      }
      const collection = quotaCollection(table)
      const day = new Date(input.now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
      const minute = Math.floor(input.now / 60_000)
      const subject = createHmac('sha256', input.quotaSalt).update(input.uid).digest('hex')
      const userPrefix = table === 'fridge_vision_quota' ? 'user' : 'day'
      const counters: Array<{
        id: string
        scope: string
        window: string | number
        limit: number
        code: 'RATE_LIMITED' | 'BUDGET_EXHAUSTED'
        expiresAt: number
      }> = [
        {
          id: `global:${day}`,
          scope: 'global-day',
          window: day,
          limit: input.dailyRequestBudget,
          code: 'BUDGET_EXHAUSTED',
          expiresAt: input.now + 3 * 86_400_000,
        },
        {
          id: `${userPrefix}:${subject}:${day}`,
          scope: 'user-day',
          window: day,
          limit: input.userDailyLimit,
          code: 'RATE_LIMITED',
          expiresAt: input.now + 3 * 86_400_000,
        },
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

      const keys = counters.map(counter => ({
        quotaKey: createHash('sha256').update(counter.id).digest('hex'),
        scope: counter.scope,
        window: counter.window,
        limit: counter.limit,
        code: counter.code,
        expiresAt: counter.expiresAt,
      }))
      const sortedKeys = [...keys].sort((a, b) => a.quotaKey.localeCompare(b.quotaKey))

      await runInTransaction(pool, async (client) => {
        const res = await client.query<{ id: string, doc: Record<string, unknown> }>(
          'SELECT id, doc FROM cook.documents WHERE collection = $1 AND id = ANY($2::text[]) FOR UPDATE',
          [collection, sortedKeys.map(k => k.quotaKey)],
        )
        const currentDocs = new Map(res.rows.map(row => [row.id, row.doc]))
        const writes: Array<{ quotaKey: string, doc: Record<string, unknown> }> = []
        for (const entry of keys) {
          const existing = currentDocs.get(entry.quotaKey)
          if (table === 'ai_quota' && existing
            && (existing.scope !== entry.scope || existing.window !== entry.window)) {
            throw new QuotaLimitError('SERVICE_UNAVAILABLE')
          }
          const count = existing == null ? 0 : existing.count
          if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
            throw new QuotaLimitError('SERVICE_UNAVAILABLE')
          if (count >= entry.limit)
            throw new QuotaLimitError(entry.code)
          const nextDoc = table === 'fridge_vision_quota'
            ? {
                count: count + 1,
                expiresAt: new Date(entry.expiresAt).toISOString(),
              }
            : {
                scope: entry.scope,
                window: entry.window,
                count: count + 1,
                updatedAt: input.now,
                expiresAt: new Date(entry.expiresAt).toISOString(),
              }
          writes.push({ quotaKey: entry.quotaKey, doc: nextDoc })
        }
        writes.sort((a, b) => a.quotaKey.localeCompare(b.quotaKey))
        for (const item of writes) {
          await client.query(
            `INSERT INTO cook.documents (collection, id, doc, updated_at)
             VALUES ($1, $2, $3::jsonb, NOW())
             ON CONFLICT (collection, id) DO UPDATE SET doc = EXCLUDED.doc, updated_at = NOW()`,
            [collection, item.quotaKey, JSON.stringify(item.doc)],
          )
        }
      })
    },

    async cleanupExpiredQuota(table: QuotaTable, now: number) {
      const collection = quotaCollection(table)
      const limit = table === 'fridge_vision_quota' ? 30 : 100
      await pool.query(
        `DELETE FROM cook.documents
         WHERE collection = $1
           AND id IN (
             SELECT id FROM cook.documents
             WHERE collection = $1
               AND id ~ '^[a-f0-9]{64}$'
               AND NULLIF(doc->>'expiresAt', '') IS NOT NULL
               AND (doc->>'expiresAt')::timestamptz < to_timestamp($2 / 1000.0)
             LIMIT $3
           )`,
        [collection, now, limit],
      )
    },
  }
}

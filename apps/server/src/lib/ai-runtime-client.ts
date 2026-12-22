import { createHmac, randomUUID } from 'node:crypto'

export type CookAiRuntimeErrorCode
  = | 'MODEL_TIMEOUT'
    | 'RATE_LIMITED'
    | 'INVALID_MODEL_RESPONSE'
    | 'SERVICE_UNAVAILABLE'

export class CookAiRuntimeError extends Error {
  readonly code: CookAiRuntimeErrorCode

  constructor(code: CookAiRuntimeErrorCode, message?: string) {
    super(message || code)
    this.name = 'CookAiRuntimeError'
    this.code = code
  }
}

export interface CookAiRuntimeConfig {
  enabled: boolean
  conflict: boolean
  origin: string
  signingSecret: string
}

const GENERATE_PATH = '/internal/v1/ai/generate'
const VALID_SECRET_RE = /^[\x21-\x7E]{32,512}$/

export function readCookAiRuntimeConfig(
  env: Record<string, string | undefined>,
): CookAiRuntimeConfig {
  const origin = (env.COOK_AI_RUNTIME_ORIGIN || 'http://yunlefun-ai-runtime:3000').trim().replace(/\/+$/, '')
  const signingSecret = (env.COOK_AI_SIGNING_SECRET || '').trim()
  const hasDirectIntentKey = Boolean((env.COOK_AI_DEEPSEEK_API_KEY || '').trim())
  const hasDirectVisionKey = Boolean((env.COOK_FRIDGE_VISION_DEEPSEEK_API_KEY || '').trim())
  const conflict = Boolean(signingSecret) && (hasDirectIntentKey || hasDirectVisionKey)
  const enabled = !conflict && VALID_SECRET_RE.test(signingSecret)
  return {
    enabled,
    conflict,
    origin,
    signingSecret,
  }
}

export interface CookAiRuntimeMessage {
  role: 'system' | 'user' | 'assistant'
  content: string | Array<{ type: 'text', text: string } | { type: 'image_url', image_url: { url: string } }>
}

export interface CookAiRuntimeClient {
  completeJson: (input: {
    capability: 'json-text' | 'json-vision'
    uid: string
    messages: CookAiRuntimeMessage[]
    maxOutputTokens: number
    temperatureMilli: number
    timeoutMs: number
  }) => Promise<unknown>
}

export function createCookAiRuntimeClient(options: {
  origin: string
  signingSecret: string
  fetchImpl?: typeof fetch
}): CookAiRuntimeClient {
  const origin = options.origin.replace(/\/+$/, '')
  const signingSecret = options.signingSecret
  const fetchImpl = options.fetchImpl ?? globalThis.fetch

  return {
    async completeJson(input) {
      const rawBody = JSON.stringify({
        appId: 'cook',
        capability: input.capability,
        uid: input.uid,
        requestId: randomUUID(),
        timestamp: Date.now(),
        maxMicroPoints: 1,
        input: {
          messages: input.messages,
          maxOutputTokens: input.maxOutputTokens,
          temperatureMilli: input.temperatureMilli,
        },
      })
      const signature = createHmac('sha256', signingSecret)
        .update(`POST\n${GENERATE_PATH}\n${rawBody}`)
        .digest('hex')

      let response: Response
      try {
        response = await fetchImpl(`${origin}${GENERATE_PATH}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            'X-AI-Signature': signature,
          },
          body: rawBody,
          redirect: 'error',
          signal: AbortSignal.timeout(input.timeoutMs),
        })
      }
      catch (error) {
        const name = error instanceof Error ? error.name : ''
        if (name === 'AbortError' || name === 'TimeoutError')
          throw new CookAiRuntimeError('MODEL_TIMEOUT')
        throw new CookAiRuntimeError('SERVICE_UNAVAILABLE')
      }

      if (response.status === 408 || response.status === 504)
        throw new CookAiRuntimeError('MODEL_TIMEOUT')
      if (response.status === 429)
        throw new CookAiRuntimeError('RATE_LIMITED')
      if (response.status === 422)
        throw new CookAiRuntimeError('INVALID_MODEL_RESPONSE')
      if (!response.ok)
        throw new CookAiRuntimeError('SERVICE_UNAVAILABLE', `HTTP_${response.status}`)

      let payload: Record<string, unknown>
      try {
        payload = await response.json() as Record<string, unknown>
      }
      catch {
        throw new CookAiRuntimeError('INVALID_MODEL_RESPONSE')
      }
      const result = payload?.result
      if (!result || typeof result !== 'object' || Array.isArray(result) || !('json' in result))
        throw new CookAiRuntimeError('INVALID_MODEL_RESPONSE')
      return (result as { json: unknown }).json
    },
  }
}

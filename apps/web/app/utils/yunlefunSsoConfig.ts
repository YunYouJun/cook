import {
  isSecureAuthUrl,
  normalizeIssuerUrl,
  normalizeScope,
  YLF_AUTH_ISSUER,
  YLF_PLATFORM_API_RESOURCE,
} from '@yunlefun/auth'

export interface YunlefunSsoConfigInput {
  clientId?: string
  issuer?: string
  redirectUri?: string
  redirectUris?: string | string[]
  resource?: string
  scope?: string | string[]
}

export interface YunlefunSsoConfigContext {
  currentOrigin: string
}

export interface YunlefunSsoConfig {
  clientId: string
  issuer: string
  redirectUri: string
  resource: string
  scope: string
}

export type YunlefunSsoConfigResult
  = | { ok: true, config: YunlefunSsoConfig }
    | { ok: false, message: string }

const CLIENT_ID_RE = /^[\w.-]{1,64}$/

export function resolveYunlefunSsoConfig(
  input: YunlefunSsoConfigInput,
  context: YunlefunSsoConfigContext,
): YunlefunSsoConfigResult {
  const clientId = normalizeValue(input.clientId)
  const rawIssuer = normalizeValue(input.issuer) || YLF_AUTH_ISSUER
  const issuer = normalizeSafeIssuer(rawIssuer)
  const resource = normalizeCallbackOrResourceUrl(normalizeValue(input.resource) || YLF_PLATFORM_API_RESOURCE)
  const webRedirectUris = readWebRedirectUris(input.redirectUris ?? input.redirectUri)
  const redirectUri = webRedirectUris.find(uri => new URL(uri).origin === context.currentOrigin)
  const scope = normalizeScope(input.scope ?? 'openid profile email offline_access')

  if (!CLIENT_ID_RE.test(clientId)
    || !issuer
    || !resource
    || webRedirectUris.length === 0
    || scope.length === 0) {
    return {
      ok: false,
      message: '登录服务尚未完成 OAuth 2.1 配置',
    }
  }

  if (!redirectUri) {
    return {
      ok: false,
      message: '当前域名尚未登记为登录回跳地址',
    }
  }

  return {
    ok: true,
    config: {
      clientId,
      issuer,
      redirectUri,
      resource,
      scope,
    },
  }
}

function readWebRedirectUris(value: string | string[] | undefined): string[] {
  const candidates = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[\n,]/)
      : []

  return [...new Set(candidates
    .map(candidate => normalizeCallbackOrResourceUrl(candidate.trim()))
    .filter(Boolean))]
}

function normalizeSafeIssuer(value: string): string {
  try {
    const normalized = normalizeIssuerUrl(value)
    return isSecureAuthUrl(normalized) ? normalized : ''
  }
  catch {
    return ''
  }
}

function normalizeCallbackOrResourceUrl(value: string): string {
  if (!value || !isSecureAuthUrl(value))
    return ''
  try {
    const url = new URL(value)
    return url.username || url.password || url.hash ? '' : url.toString().replace(/\/+$/, '')
  }
  catch {
    return ''
  }
}

function normalizeValue(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

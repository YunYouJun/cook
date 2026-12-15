// Offline contract fixture. Only tests supply the in-memory store.
/**
 * Cook favorites / history sync (YunYouJun/cook#98).
 *
 * The `cook_user_data` collection is ADMINONLY: browsers never read or write
 * it directly. This function takes the caller from the verified CloudBase
 * session, never from the request, and always uses it as the document id, so
 * nobody can read, overwrite or pre-create another account's document.
 */

const { Buffer } = require('node:buffer')
const { createHash } = require('node:crypto')
const process = require('node:process')
const { membershipAccessExpiry } = require('../../cloudfunctions/cook-user-data/membership-access')
const { normalizeUserData, mergeUserData } = require('../../cloudfunctions/cook-user-data/user-data.cjs')

const COLLECTION = 'cook_user_data'
const IDENTITY_URL = 'https://auth.yunle.fun/api/auth/oauth2/userinfo'
const ACCOUNT_URL = 'https://api.yunle.fun/v1/account/me'
const AUTH_TIMEOUT_MS = 5000
const USER_DATA_VERSION = 1
const MAX_DOCUMENT_BYTES = 256 * 1024
const LIST_LIMITS = {
  favorites: 5000,
  favoriteRemovals: 1000,
  histories: 500,
  historyRemovals: 1000,
}
const ANON_UIDS = new Set(['', 'anon'])

class AccountDeletionInProgress extends Error {}
class LoginRequiredError extends Error {}

let fetchImpl = globalThis.fetch

async function readStoredDocument(reference) {
  try {
    const { data } = await reference.get()
    return (Array.isArray(data) ? data[0] : data) ?? null
  }
  catch (error) {
    if (error?.code === 'DOCUMENT_NOT_FOUND')
      return null
    throw error
  }
}

// Same read-only contract as account-api/lib/orders.js: canonical uid first,
// then legacy userId documents. No client-supplied entitlement is trusted.
async function activeMembership(uid, now) {
  const collection = getApp().database().collection('user_memberships')
  const canonical = await readStoredDocument(collection.doc(uid))
  let membership = canonical && (!canonical.userId || canonical.userId === uid) ? canonical : null
  if (!membership) {
    const legacy = await collection.where({ userId: uid }).limit(10).get()
    if (Array.isArray(legacy.data))
      membership = legacy.data.find(item => item?._id === uid) || legacy.data[0]
  }
  const expireAt = membershipAccessExpiry(membership)
  return Number.isSafeInteger(expireAt) && expireAt > now
}

let app

function getApp() {
  if (!app)
    throw new Error('Use the PostgreSQL REST service')
  return app
}

async function accountDeletionBlocksSync(uid) {
  const profile = await readStoredDocument(getApp().database().collection('user_profiles').doc(uid))
  return profile && (profile.deletionStatus === 'pending'
    || profile.deletionStatus === 'finalizing'
    || profile.deletionStatus === 'completed'
    || profile.deletedAt
    || profile.authDeletedAt)
}

/** The signed-in, non-anonymous caller, or '' when there is none. */
function callerUid() {
  try {
    const info = getApp().auth().getUserInfo()
    const uid = info && info.uid ? String(info.uid) : ''
    return ANON_UIDS.has(uid) || (info && info.isAnonymous === true) ? '' : uid
  }
  catch {
    return ''
  }
}

function extractBearerToken(headers) {
  if (!isRecord(headers))
    return { present: false, token: '' }
  let raw
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === 'authorization') {
      if (raw !== undefined)
        return { present: true, token: '' }
      raw = value
    }
  }
  if (raw === undefined)
    return { present: false, token: '' }
  if (typeof raw !== 'string')
    return { present: true, token: '' }
  const match = raw.trim().match(/^Bearer\s+(\S+)$/i)
  const token = match ? match[1] : ''
  if (!token || Buffer.byteLength(token) > 16_384 || !/^[\x21-\x7E]+$/.test(token))
    return { present: true, token: '' }
  return { present: true, token }
}

async function boundedJson(http, maximum) {
  const declared = http.headers.get('content-length')
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > maximum))
    return null
  if (!http.body)
    return null
  const reader = http.body.getReader()
  let length = 0
  const chunks = []
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done)
        break
      length += value.byteLength
      if (length > maximum)
        return null
      chunks.push(Buffer.from(value))
    }
  }
  finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }
  catch {
    return null
  }
}

function allowLegacyCloudBaseAuth() {
  return process.env.COOK_ALLOW_LEGACY_CLOUDBASE_AUTH !== 'false'
}

async function fixedAuthFetch(url, token) {
  const http = await fetchImpl(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
  })
  if (http.redirected || (http.url && http.url !== url))
    throw new LoginRequiredError()
  return http
}

function verifiedOidcUid(profile) {
  if (!isRecord(profile) || typeof profile.sub !== 'string' || !/^[\w.:-]{1,256}$/.test(profile.sub)
    || ANON_UIDS.has(profile.sub) || ['anonymous', 'service_account'].includes(profile.sub.toLowerCase())
    || profile.is_anonymous === true || profile.isAnonymous === true || profile.role === 'anonymous'
    || profile.user_metadata?.is_anonymous === true || profile.user_metadata?.isAnonymous === true
    || (profile.status !== undefined && (typeof profile.status !== 'string' || !['ACTIVE', 'DEFAULT'].includes(profile.status.toUpperCase())))) {
    return ''
  }
  return profile.sub
}

async function resolveCaller(event) {
  const { present, token } = extractBearerToken(event?.headers)
  if (!present) {
    if (!allowLegacyCloudBaseAuth())
      throw new LoginRequiredError()
    const uid = callerUid()
    if (!uid)
      throw new LoginRequiredError()
    return { uid, authMode: 'cloudbase', token: '' }
  }
  if (!token)
    throw new LoginRequiredError()
  const http = await fixedAuthFetch(IDENTITY_URL, token)
  if (http.status === 400 || http.status === 401 || http.status === 403) {
    if (allowLegacyCloudBaseAuth()) {
      const legacyUid = callerUid()
      if (legacyUid)
        return { uid: legacyUid, authMode: 'cloudbase', token: '' }
    }
    throw new LoginRequiredError()
  }
  if (!http.ok)
    throw new Error(`identity_status_${http.status}`)
  const profile = await boundedJson(http, 262_144)
  const uid = verifiedOidcUid(profile)
  if (!uid)
    throw new LoginRequiredError()
  return { uid, authMode: 'oidc', token }
}

async function hasActiveMembership(uid, authMode, token, now) {
  if (authMode === 'oidc' && token) {
    let http
    try {
      http = await fixedAuthFetch(ACCOUNT_URL, token)
    }
    catch (error) {
      if (error instanceof LoginRequiredError || !allowLegacyCloudBaseAuth())
        throw error
      return activeMembership(uid, now)
    }
    if (http.status === 400 || http.status === 401 || http.status === 403)
      throw new LoginRequiredError()
    if (http.ok) {
      const account = await boundedJson(http, 16_384)
      if (account?.code === 'login_required')
        throw new LoginRequiredError()
      const membership = account?.membership
      if (isRecord(membership) && typeof membership.isActive === 'boolean'
        && (membership.expireAt === null || (Number.isSafeInteger(membership.expireAt) && membership.expireAt >= 0))) {
        return membership.isActive === true && Number.isSafeInteger(membership.expireAt) && membership.expireAt > now
      }
      throw new Error('account_invalid_response')
    }
    if (!allowLegacyCloudBaseAuth())
      throw new Error(`account_status_${http.status}`)
  }
  return activeMembership(uid, now)
}

function fail(code) {
  return { ok: false, code }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Check the shape and size of an uploaded document. Entry contents are
 * normalised again by every client that reads them.
 */
function readDocument(value) {
  if (!isRecord(value) || value.version !== USER_DATA_VERSION)
    return null
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_DOCUMENT_BYTES)
    return null

  const document = { version: USER_DATA_VERSION }
  for (const [key, limit] of Object.entries(LIST_LIMITS)) {
    const list = value[key] ?? []
    if (!Array.isArray(list) || list.length > limit || !list.every(isRecord))
      return null
    document[key] = list
  }
  const clearedAt = value.historyClearedAt ?? 0
  if (typeof clearedAt !== 'number' || !Number.isFinite(clearedAt) || clearedAt < 0)
    return null
  document.historyClearedAt = clearedAt
  return document
}

function stripMeta(doc) {
  if (!isRecord(doc))
    return null
  const { _id, _openid, ...rest } = doc
  return rest
}

async function getDocument(uid) {
  const doc = await readStoredDocument(getApp().database().collection(COLLECTION).doc(uid))
  return { ok: true, document: stripMeta(doc) }
}

async function setDocument(uid, input, now) {
  const document = readDocument(input)
  if (!document)
    return fail('INVALID_DOCUMENT')
  let deletionBlocked = false
  try {
    // Both new sync and old set callers merge inside the same transaction. A
    // snapshot read before another device's write can never erase that write.
    return await getApp().database().runTransaction(async (transaction) => {
      const reference = transaction.collection(COLLECTION).doc(uid)
      const raw = await readStoredDocument(reference)
      const previous = raw == null ? readDocument({ version: USER_DATA_VERSION }) : readDocument(stripMeta(raw))
      if (!previous)
        return fail('INVALID_REMOTE')
      const merged = { version: USER_DATA_VERSION, ...mergeUserData(normalizeUserData(previous), normalizeUserData(document), now), updatedAt: now }
      if (!readDocument(merged))
        return fail('DOCUMENT_LIMIT')
      await reference.set(merged)
      // Recheck against the current profile while the staged write holds the library lock.
      // A profile read inside this transaction would still see its earlier snapshot.
      if (await accountDeletionBlocksSync(uid)) {
        deletionBlocked = true
        throw new AccountDeletionInProgress()
      }
      return { ok: true, document: merged, updatedAt: now, protocolVersion: 2 }
    })
  }
  catch (error) {
    if (deletionBlocked || error instanceof AccountDeletionInProgress)
      return fail('LOGIN_REQUIRED')
    throw error
  }
}

async function main(event = {}) {
  try {
    const { uid, authMode, token } = await resolveCaller(event)
    // Binding only: never use a client value to choose a document. This rejects
    // an SDK session change that occurs while the browser awaits initialization.
    if (event.ownerDigest !== undefined && event.ownerDigest !== createHash('sha256').update(uid).digest('hex'))
      return fail('SESSION_CHANGED')

    // A still-valid token must not read or recreate an account's sync copy
    // during the cooling-off period or after the deletion worker removes it.
    if (await accountDeletionBlocksSync(uid))
      return fail('LOGIN_REQUIRED')
    if (!await hasActiveMembership(uid, authMode, token, Date.now()))
      return fail('MEMBERSHIP_REQUIRED')
    switch (event.action) {
      case 'capabilities':
        return { ok: true, protocolVersion: 2 }
      case 'get':
        return await getDocument(uid)
      case 'set':
      case 'sync':
        return await setDocument(uid, event.document, Date.now())
      default:
        return fail('UNKNOWN_ACTION')
    }
  }
  catch (error) {
    if (error instanceof LoginRequiredError || error instanceof AccountDeletionInProgress)
      return fail('LOGIN_REQUIRED')
    // SDK messages can contain document IDs or payloads; keep logs categorical.
    console.error('[cook-user-data]', 'request_failed')
    return fail('INTERNAL_ERROR')
  }
}

exports.main = main
exports._internal = {
  ACCOUNT_URL,
  COLLECTION,
  IDENTITY_URL,
  LIST_LIMITS,
  MAX_DOCUMENT_BYTES,
  readDocument,
  setAppForTest(nextApp) {
    app = nextApp
  },
  setFetchForTest(nextFetch) {
    fetchImpl = nextFetch
  },
}

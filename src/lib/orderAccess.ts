import { createHmac } from 'node:crypto'
import { stripOrderPrefix } from '../utils/orderNumberFormat'
import { passwordsMatch } from './adminAuth'

const DEFAULT_TTL_DAYS = 30

function readEnv(name: string): string {
  const fromMeta = (import.meta as ImportMeta & { env?: Record<string, string> }).env?.[name]
  if (fromMeta) return fromMeta
  return process.env[name] || ''
}

function accessKey(): string {
  return readEnv('SUPABASE_SERVICE_ROLE_KEY')
}

function ttlMs(): number {
  const days = Number(readEnv('ORDER_ACCESS_TTL_DAYS') || DEFAULT_TTL_DAYS)
  const safe = Number.isFinite(days) && days > 0 ? days : DEFAULT_TTL_DAYS
  return safe * 24 * 60 * 60 * 1000
}

/** Stari tokeni bez TTL-a (goli HMAC). Default: dopušteni do cutoff datuma. */
function legacyAllowed(): boolean {
  const flag = String(readEnv('ORDER_ACCESS_ALLOW_LEGACY') || 'true').toLowerCase()
  if (flag === '0' || flag === 'false' || flag === 'no') return false
  const cutoff = readEnv('ORDER_ACCESS_LEGACY_UNTIL')
  if (cutoff) {
    const ts = Date.parse(cutoff)
    if (Number.isFinite(ts) && Date.now() > ts) return false
  }
  // Default true tijekom prijelaza — postavi ORDER_ACCESS_ALLOW_LEGACY=false nakon ~30 dana
  return true
}

export type OrderAccessResult =
  | { ok: true }
  | { ok: false; reason: 'missing' | 'invalid' | 'expired' | 'legacy_disabled' }

function signPayload(payload: string): string {
  return createHmac('sha256', accessKey()).update(payload).digest('base64url')
}

/** Novi format: v1.<payload>.<sig> gdje je payload { o, exp }. */
export function createOrderAccessToken(orderNumber: string): string {
  const key = accessKey()
  if (!key) return ''
  const id = stripOrderPrefix(orderNumber)
  const payload = Buffer.from(
    JSON.stringify({ o: id, exp: Date.now() + ttlMs() }),
  ).toString('base64url')
  return `v1.${payload}.${signPayload(`v1:${payload}`)}`
}

function verifyLegacy(orderNumber: string, token: string): OrderAccessResult {
  if (!legacyAllowed()) return { ok: false, reason: 'legacy_disabled' }
  const id = stripOrderPrefix(orderNumber)
  const expected = createHmac('sha256', accessKey())
    .update(`order-access:${id}`)
    .digest('base64url')
  if (!passwordsMatch(token, expected)) return { ok: false, reason: 'invalid' }
  return { ok: true }
}

export function verifyOrderAccessTokenDetailed(
  orderNumber: string,
  token: string | null | undefined,
): OrderAccessResult {
  if (!token || !accessKey()) return { ok: false, reason: 'missing' }

  if (token.startsWith('v1.')) {
    const parts = token.split('.')
    if (parts.length !== 3) return { ok: false, reason: 'invalid' }
    const payload = parts[1]
    const signature = parts[2]
    const expected = signPayload(`v1:${payload}`)
    if (!passwordsMatch(signature, expected)) return { ok: false, reason: 'invalid' }
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as {
        o?: string
        exp?: number
      }
      const id = stripOrderPrefix(orderNumber)
      if (typeof data.o !== 'string' || data.o !== id) {
        return { ok: false, reason: 'invalid' }
      }
      if (typeof data.exp !== 'number' || data.exp <= Date.now()) {
        return { ok: false, reason: 'expired' }
      }
      return { ok: true }
    } catch {
      return { ok: false, reason: 'invalid' }
    }
  }

  return verifyLegacy(orderNumber, token)
}

export function verifyOrderAccessToken(
  orderNumber: string,
  token: string | null | undefined,
): boolean {
  return verifyOrderAccessTokenDetailed(orderNumber, token).ok
}

export function orderAccessErrorMessage(
  reason: 'missing' | 'invalid' | 'expired' | 'legacy_disabled',
): string {
  switch (reason) {
    case 'expired':
      return 'Poveznica za pregled narudžbe je istekla. Za podatke o plaćanju kontaktirajte nas.'
    case 'legacy_disabled':
      return 'Ova poveznica više nije valjana. Otvorite noviju poveznicu iz emaila ili nas kontaktirajte.'
    case 'missing':
    case 'invalid':
    default:
      return 'Poveznica za pregled narudžbe nije valjana.'
  }
}

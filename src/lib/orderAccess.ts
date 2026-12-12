import { createHmac } from 'node:crypto'
import { stripOrderPrefix } from '../utils/orderNumberFormat'
import { passwordsMatch } from './adminAuth'

/**
 * Tajni link na potvrdu narudžbe.
 * Ključ je service role (već postoji na serveru), ne admin lozinka,
 * da promjena lozinke ne pokvari stare email linkove.
 */
function accessKey(): string {
  return import.meta.env.SUPABASE_SERVICE_ROLE_KEY || ''
}

export function createOrderAccessToken(orderNumber: string): string {
  const key = accessKey()
  if (!key) return ''
  const id = stripOrderPrefix(orderNumber)
  return createHmac('sha256', key).update(`order-access:${id}`).digest('base64url')
}

export function verifyOrderAccessToken(
  orderNumber: string,
  token: string | null | undefined,
): boolean {
  if (!token || !accessKey()) return false
  const expected = createOrderAccessToken(orderNumber)
  if (!expected) return false
  return passwordsMatch(token, expected)
}

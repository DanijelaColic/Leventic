/**
 * Trajnost idempotency ključa kroz refresh — bez PII.
 * sessionStorage: samo key + cartFingerprint + timestamps.
 */

const STORAGE_KEY = 'eko-leventic-checkout-attempt'
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export type CheckoutAttempt = {
  key: string
  cartFingerprint: string
  createdAt: number
  lastOrderNumber?: string
}

function readRaw(): CheckoutAttempt | null {
  if (typeof sessionStorage === 'undefined') return null
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as CheckoutAttempt
    if (!parsed?.key || !parsed.cartFingerprint || !parsed.createdAt) return null
    if (Date.now() - parsed.createdAt > MAX_AGE_MS) {
      sessionStorage.removeItem(STORAGE_KEY)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function writeRaw(attempt: CheckoutAttempt) {
  if (typeof sessionStorage === 'undefined') return
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(attempt))
}

export function cartFingerprintFromItems(
  items: Array<{ productId: string; quantity: number; price: number }>,
  deliveryMethod: string,
): string {
  const normalized = [...items]
    .map((i) => `${i.productId}:${i.quantity}:${i.price}`)
    .sort()
    .join('|')
  return `${deliveryMethod}::${normalized}`
}

/**
 * Vrati postojeći ključ za isti košarica-fingerprint, inače novi UUID.
 * Namjerna nova narudžba = drugačiji fingerprint ili clear nakon uspjeha.
 */
export function getOrCreateCheckoutAttemptKey(cartFingerprint: string): string {
  const existing = readRaw()
  if (existing && existing.cartFingerprint === cartFingerprint) {
    return existing.key
  }

  const key =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `cko-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

  writeRaw({
    key,
    cartFingerprint,
    createdAt: Date.now(),
  })
  return key
}

/** Zadrži isti ključ nakon mrežne greške / nepoznatog ishoda. */
export function rememberCheckoutAttemptKey(
  key: string,
  cartFingerprint: string,
  lastOrderNumber?: string,
) {
  writeRaw({
    key,
    cartFingerprint,
    createdAt: readRaw()?.createdAt || Date.now(),
    lastOrderNumber,
  })
}

/** Nakon uspješne narudžbe i emaila — novi pokušaj dobiva novi ključ. */
export function clearCheckoutAttempt() {
  if (typeof sessionStorage === 'undefined') return
  sessionStorage.removeItem(STORAGE_KEY)
}

export function peekCheckoutAttempt(): CheckoutAttempt | null {
  return readRaw()
}

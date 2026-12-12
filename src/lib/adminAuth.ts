import { createHmac, timingSafeEqual } from 'node:crypto'
import type { AstroCookies } from 'astro'

export const ADMIN_COOKIE = 'admin_session'
const SESSION_MS = 8 * 60 * 60 * 1000

export function getAdminPassword(): string {
  return import.meta.env.ADMIN_PASSWORD || ''
}

/**
 * Lozinka koja je dugačka, ali sadrži ime obrta ili riječ "admin",
 * i dalje se da pogoditi. Ovo ne blokira prijavu — samo upozorenje u logu.
 */
export function passwordLooksWeak(password: string): boolean {
  if (password.length < 16) return true
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((pattern) =>
    pattern.test(password),
  ).length
  if (classes < 3) return true
  return /leventic|admin|password|lozinka|12345/i.test(password)
}

/** Usporedba koja ne otkriva duljinu ni sadržaj kroz vrijeme odgovora. */
export function passwordsMatch(input: string, expected: string): boolean {
  const inputBuf = Buffer.from(input)
  const expectedBuf = Buffer.from(expected)
  if (expectedBuf.length === 0 || inputBuf.length !== expectedBuf.length) {
    timingSafeEqual(inputBuf, inputBuf)
    return false
  }
  return timingSafeEqual(inputBuf, expectedBuf)
}

function sign(payload: string): string {
  return createHmac('sha256', getAdminPassword()).update(payload).digest('base64url')
}

export function createSessionToken(): string {
  if (!getAdminPassword()) {
    throw new Error('ADMIN_PASSWORD nije postavljen')
  }
  const payload = Buffer.from(
    JSON.stringify({ exp: Date.now() + SESSION_MS }),
  ).toString('base64url')
  return `${payload}.${sign(payload)}`
}

export function verifySessionToken(token: string): boolean {
  const password = getAdminPassword()
  if (!password) return false

  const dot = token.indexOf('.')
  if (dot <= 0) return false
  const payload = token.slice(0, dot)
  const signature = token.slice(dot + 1)
  const expected = sign(payload)
  if (!passwordsMatch(signature, expected)) return false

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as {
      exp?: number
    }
    return typeof data.exp === 'number' && data.exp > Date.now()
  } catch {
    return false
  }
}

const cookieOptions = {
  httpOnly: true,
  secure: import.meta.env.PROD,
  sameSite: 'lax' as const,
  path: '/',
  maxAge: SESSION_MS / 1000,
}

export function setAdminCookie(cookies: AstroCookies, token: string) {
  cookies.set(ADMIN_COOKIE, token, cookieOptions)
}

export function clearAdminCookie(cookies: AstroCookies) {
  cookies.delete(ADMIN_COOKIE, { path: '/' })
}

/** null = prijava vrijedi. Inače vrati 401 Response i prekini handler. */
export function requireAdmin(cookies: AstroCookies): Response | null {
  const token = cookies.get(ADMIN_COOKIE)?.value
  if (!token || !verifySessionToken(token)) {
    return new Response(JSON.stringify({ error: 'Niste prijavljeni' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  return null
}

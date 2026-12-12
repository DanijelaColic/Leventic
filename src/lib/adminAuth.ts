import { createHmac, timingSafeEqual } from 'node:crypto'
import type { AstroCookies } from 'astro'
import { requireAllowedOrigin, requireMutatingMethod } from './csrf'

export const ADMIN_COOKIE = 'admin_session'
const SESSION_MS = 8 * 60 * 60 * 1000

function readEnv(name: string): string {
  const fromMeta = (import.meta as ImportMeta & { env?: Record<string, string> }).env?.[name]
  if (fromMeta) return fromMeta
  return process.env[name] || ''
}

export function getAdminPassword(): string {
  return readEnv('ADMIN_PASSWORD')
}

/** Zasebni tajni ključ za potpis sesije — ne smije biti ADMIN_PASSWORD. */
export function getAdminSessionSecret(): string {
  return readEnv('ADMIN_SESSION_SECRET')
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

/**
 * Otisak lozinke u sesiji — promjena ADMIN_PASSWORD poništava postojeće sesije
 * bez mijenjanja ADMIN_SESSION_SECRET.
 */
function passwordFingerprint(): string {
  const secret = getAdminSessionSecret()
  const password = getAdminPassword()
  if (!secret || !password) return ''
  return createHmac('sha256', secret)
    .update(`admin-password-fp:${password}`)
    .digest('base64url')
    .slice(0, 24)
}

function sign(payload: string): string {
  return createHmac('sha256', getAdminSessionSecret()).update(payload).digest('base64url')
}

export function createSessionToken(): string {
  if (!getAdminPassword()) {
    throw new Error('ADMIN_PASSWORD nije postavljen')
  }
  if (!getAdminSessionSecret()) {
    throw new Error('ADMIN_SESSION_SECRET nije postavljen')
  }
  const payload = Buffer.from(
    JSON.stringify({
      exp: Date.now() + SESSION_MS,
      pf: passwordFingerprint(),
    }),
  ).toString('base64url')
  return `${payload}.${sign(payload)}`
}

export function verifySessionToken(token: string): boolean {
  if (!getAdminPassword() || !getAdminSessionSecret()) return false

  const dot = token.indexOf('.')
  if (dot <= 0) return false
  const payload = token.slice(0, dot)
  const signature = token.slice(dot + 1)
  const expected = sign(payload)
  if (!passwordsMatch(signature, expected)) return false

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString()) as {
      exp?: number
      pf?: string
    }
    if (typeof data.exp !== 'number' || data.exp <= Date.now()) return false
    const fp = passwordFingerprint()
    if (!fp || typeof data.pf !== 'string' || !passwordsMatch(data.pf, fp)) {
      return false
    }
    return true
  } catch {
    return false
  }
}

function isProdRuntime(): boolean {
  const env = (import.meta as ImportMeta & { env?: { PROD?: boolean } }).env
  if (typeof env?.PROD === 'boolean') return env.PROD
  return process.env.NODE_ENV === 'production'
}

const cookieOptions = {
  httpOnly: true,
  secure: isProdRuntime(),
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

function unauthorized(message = 'Niste prijavljeni'): Response {
  return new Response(JSON.stringify({ error: message }), {
    status: 401,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  })
}

/** null = prijava vrijedi. Inače vrati 401 Response i prekini handler. */
export function requireAdmin(cookies: AstroCookies): Response | null {
  const token = cookies.get(ADMIN_COOKIE)?.value
  if (!token || !verifySessionToken(token)) {
    return unauthorized()
  }
  return null
}

/**
 * Mutirajuće admin operacije: metoda + Origin/Referer CSRF + sesija.
 */
export function requireAdminMutation(
  request: Request,
  cookies: AstroCookies,
): Response | null {
  const methodDenied = requireMutatingMethod(request)
  if (methodDenied) return methodDenied
  const csrfDenied = requireAllowedOrigin(request)
  if (csrfDenied) return csrfDenied
  return requireAdmin(cookies)
}

export { SESSION_MS }

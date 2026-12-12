import type { APIRoute } from 'astro'
import {
  createSessionToken,
  getAdminPassword,
  passwordLooksWeak,
  passwordsMatch,
  setAdminCookie,
} from '../../../lib/adminAuth'
import {
  clientIp,
  rateLimitStatus,
  recordRateLimitHit,
  resetRateLimit,
  tooManyRequests,
} from '../../../lib/rateLimit'

const WINDOW_MS = 15 * 60 * 1000
const MAX_ATTEMPTS = 8

export const POST: APIRoute = async ({ request, cookies, clientAddress }) => {
  const ip = clientIp(request, clientAddress)
  const key = `admin-login:${ip}`
  const status = rateLimitStatus(key, MAX_ATTEMPTS, WINDOW_MS)
  if (status.limited) {
    return tooManyRequests(
      status.retryAfterSec,
      'Previše pokušaja. Pokušajte ponovno kasnije.',
    )
  }

  try {
    const body = await request.json()
    const password = typeof body?.password === 'string' ? body.password : ''
    const expected = getAdminPassword()

    // Bez ADMIN_PASSWORD nema prijave ni sesije (ne otkrivaj konfiguraciju klijentu)
    if (!expected) {
      console.error('[admin] ADMIN_PASSWORD nije postavljen — prijava odbijena')
      return new Response(JSON.stringify({ error: 'Prijava nije dostupna' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    if (passwordLooksWeak(expected)) {
      console.error(
        '[admin] ADMIN_PASSWORD je slaba. U Vercel i lokalni .env stavite nasumičnu lozinku bez imena obrta, pa redeployajte.',
      )
    }

    if (!passwordsMatch(password, expected)) {
      recordRateLimitHit(key, WINDOW_MS)
      return new Response(JSON.stringify({ error: 'Neispravna lozinka' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    resetRateLimit(key)
    // httpOnly cookie — JavaScript na stranici je ne može pročitati ni falsificirati
    setAdminCookie(cookies, createSessionToken())

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  } catch {
    return new Response(JSON.stringify({ error: 'Neispravan zahtjev' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}

import type { APIRoute } from 'astro'
import {
  createSessionToken,
  getAdminPassword,
  getAdminSessionSecret,
  passwordLooksWeak,
  passwordsMatch,
  setAdminCookie,
} from '../../../lib/adminAuth'
import { requireAllowedOrigin } from '../../../lib/csrf'
import {
  clientIp,
  hitRateLimit,
  isRateLimited,
  resetRateLimit,
  tooManyRequests,
} from '../../../lib/rateLimit'
import { jsonHeaders } from '../../../lib/httpSecurity'

const WINDOW_MS = 15 * 60 * 1000
const MAX_ATTEMPTS = 8

export const POST: APIRoute = async ({ request, cookies, clientAddress }) => {
  const csrf = requireAllowedOrigin(request)
  if (csrf) return csrf

  const ip = clientIp(request, clientAddress)
  const key = `admin-login:${ip}`
  const status = await isRateLimited(key, MAX_ATTEMPTS, WINDOW_MS)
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

    if (!expected || !getAdminSessionSecret()) {
      console.error(
        '[admin] ADMIN_PASSWORD ili ADMIN_SESSION_SECRET nije postavljen — prijava odbijena',
      )
      return new Response(JSON.stringify({ error: 'Prijava nije dostupna' }), {
        status: 503,
        headers: jsonHeaders(),
      })
    }

    if (passwordLooksWeak(expected)) {
      console.error(
        '[admin] ADMIN_PASSWORD je slaba. U Vercel i lokalni .env stavite nasumičnu lozinku bez imena obrta, pa redeployajte.',
      )
    }

    if (!passwordsMatch(password, expected)) {
      await hitRateLimit(key, MAX_ATTEMPTS, WINDOW_MS)
      return new Response(JSON.stringify({ error: 'Neispravna lozinka' }), {
        status: 401,
        headers: jsonHeaders(),
      })
    }

    resetRateLimit(key)
    setAdminCookie(cookies, createSessionToken())

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: jsonHeaders(),
    })
  } catch {
    return new Response(JSON.stringify({ error: 'Neispravan zahtjev' }), {
      status: 400,
      headers: jsonHeaders(),
    })
  }
}

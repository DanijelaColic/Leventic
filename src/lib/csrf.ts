/**
 * Origin / Referer provjera za mutirajuće admin zahtjeve (CSRF).
 * Same-site fetch šalje Origin; blokiramo cross-site POST/PUT/DELETE.
 */

const DEFAULT_PROD_ORIGINS = [
  'https://eko-leventic.hr',
  'https://www.eko-leventic.hr',
  'https://new.eko-leventic.hr',
  'https://leventic.vercel.app',
]

function isProd(): boolean {
  const fromMeta = (import.meta as ImportMeta & { env?: Record<string, unknown> }).env?.PROD
  if (typeof fromMeta === 'boolean') return fromMeta
  return process.env.NODE_ENV === 'production'
}

function configuredOrigins(): string[] {
  const fromMeta = (import.meta as ImportMeta & { env?: Record<string, string> }).env
    ?.ALLOWED_ADMIN_ORIGINS
  const extra = (fromMeta || process.env.ALLOWED_ADMIN_ORIGINS || '')
    .split(',')
    .map((s: string) => s.trim())
    .filter(Boolean)
  const list = [...DEFAULT_PROD_ORIGINS, ...extra]
  if (!isProd()) {
    list.push(
      'http://localhost:4321',
      'http://127.0.0.1:4321',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
    )
  }
  return list
}

function originFromUrl(value: string | null): string | null {
  if (!value) return null
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

export function requestOrigin(request: Request): string | null {
  return (
    originFromUrl(request.headers.get('origin')) ||
    originFromUrl(request.headers.get('referer'))
  )
}

export function isAllowedAdminOrigin(request: Request): boolean {
  const origin = requestOrigin(request)
  if (!origin) {
    // Neki stariji klijenti ne šalju Origin na same-origin POST — u produkciji tražimo barem Referer
    return !isProd()
  }
  return configuredOrigins().includes(origin)
}

export function requireAllowedOrigin(request: Request): Response | null {
  if (isAllowedAdminOrigin(request)) return null
  return new Response(JSON.stringify({ error: 'Zahtjev odbijen (CSRF)' }), {
    status: 403,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  })
}

/** Mutacije smiju biti samo POST/PUT/PATCH/DELETE. */
export function requireMutatingMethod(request: Request): Response | null {
  const method = request.method.toUpperCase()
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return new Response(JSON.stringify({ error: 'Metoda nije dopuštena' }), {
      status: 405,
      headers: {
        'Content-Type': 'application/json',
        Allow: 'POST, PUT, PATCH, DELETE',
        'Cache-Control': 'no-store',
      },
    })
  }
  return null
}

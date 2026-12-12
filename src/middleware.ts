import type { MiddlewareHandler } from 'astro'

// 301 redirects za stare URL-ove (SEO optimizacija)
// Ovo osigurava da Google i korisnici budu preusmjereni na nove stranice
const redirects: Record<string, string> = {
  '/eko-integralno-pirovo-brasno': '/shop',
  '/eko-integralno-pirovo-brasno/': '/shop',
  '/cijena': '/shop',
  '/cijena/': '/shop',
  '/narudzba': '/shop',
  '/narudzba/': '/shop',
  '/eko-bijelo-pirovo-brasno': '/shop',
  '/eko-bijelo-pirovo-brasno/': '/shop',
}

export const onRequest: MiddlewareHandler = async (context, next) => {
  const pathname = context.url.pathname

  // Provjeri da li postoji redirect za ovaj path
  if (redirects[pathname]) {
    return new Response(null, {
      status: 301, // Permanent redirect (SEO friendly)
      headers: {
        Location: redirects[pathname],
      },
    })
  }

  const response = await next()

  // Postavi na postojeći odgovor da se ne izgubi Set-Cookie (admin sesija)
  response.headers.set('X-Frame-Options', 'DENY')
  response.headers.set('X-Content-Type-Options', 'nosniff')
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  if (import.meta.env.PROD) {
    response.headers.set(
      'Strict-Transport-Security',
      'max-age=63072000; includeSubDomains',
    )
  }

  // CSP Report-Only — ne blokira; prikuplja kršenja u konzoli / report endpointu
  // Uključuje Unsplash, YouTube, Google Maps, data: (QR), Supabase fetch
  const cspReportOnly = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://images.unsplash.com https://*.supabase.co",
    "font-src 'self' data:",
    "connect-src 'self' https://*.supabase.co https://api.resend.com",
    "frame-src 'self' https://www.youtube.com https://www.google.com https://maps.google.com",
    "media-src 'self' https://www.youtube.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
  response.headers.set('Content-Security-Policy-Report-Only', cspReportOnly)

  return response
}


import type { APIRoute } from 'astro'
import { supabaseAdmin } from '../../../lib/supabase'
import { jsonHeaders } from '../../../lib/httpSecurity'

/**
 * Ručni / budući cron endpoint za cleanup_security_ephemera.
 * Ne aktivirati Vercel Cron bez odobrenja.
 * Zaštita: CRON_SECRET u Authorization: Bearer … ili x-cron-secret.
 */
export const POST: APIRoute = async ({ request }) => {
  const expected = import.meta.env.CRON_SECRET || process.env.CRON_SECRET
  if (!expected) {
    return new Response(
      JSON.stringify({ error: 'CRON_SECRET nije konfiguriran' }),
      { status: 503, headers: jsonHeaders() },
    )
  }

  const auth = request.headers.get('authorization') || ''
  const headerSecret = request.headers.get('x-cron-secret') || ''
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  if (bearer !== expected && headerSecret !== expected) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: jsonHeaders(),
    })
  }

  const { data, error } = await supabaseAdmin.rpc('cleanup_security_ephemera')
  if (error) {
    return new Response(
      JSON.stringify({ error: 'Cleanup failed', details: error.message }),
      { status: 500, headers: jsonHeaders() },
    )
  }

  return new Response(JSON.stringify({ ok: true, result: data }), {
    status: 200,
    headers: jsonHeaders(),
  })
}

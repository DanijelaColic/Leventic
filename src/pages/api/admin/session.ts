import type { APIRoute } from 'astro'
import { requireAdmin } from '../../../lib/adminAuth'

/** Provjera postoji li valjana admin sesija (cookie). */
export const GET: APIRoute = async ({ cookies }) => {
  const denied = requireAdmin(cookies)
  if (denied) return denied

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  })
}

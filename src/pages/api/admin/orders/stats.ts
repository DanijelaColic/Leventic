import type { APIRoute } from 'astro'
import { requireAdmin } from '../../../../lib/adminAuth'
import { supabaseAdmin } from '../../../../lib/supabase'
import { fetchOrderStats } from '../../../../lib/adminOrdersQuery'

/** Agregirana statistika nad cijelom orders tablicom (bez PII). */
export const GET: APIRoute = async ({ cookies }) => {
  const denied = requireAdmin(cookies)
  if (denied) return denied

  try {
    const stats = await fetchOrderStats(supabaseAdmin)
    return new Response(JSON.stringify(stats), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (error: unknown) {
    console.error('[admin/orders/stats]', error)
    const message = error instanceof Error ? error.message : 'Unknown error'
    return new Response(
      JSON.stringify({ error: 'Greška pri dohvaćanju statistike', details: message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    )
  }
}

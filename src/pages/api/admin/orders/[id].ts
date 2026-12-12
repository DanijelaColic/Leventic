import type { APIRoute } from 'astro'
import { requireAdminMutation } from '../../../../lib/adminAuth'
import { supabaseAdmin } from '../../../../lib/supabase'
import { jsonHeaders } from '../../../../lib/httpSecurity'

const ORDER_STATUSES = [
  'pending',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
] as const

// PUT - Ažuriranje statusa narudžbe (ostala polja se ne primaju s klijenta)
export const PUT: APIRoute = async ({ params, request, cookies }) => {
  const denied = requireAdminMutation(request, cookies)
  if (denied) return denied

  try {
    const { id } = params
    const body = await request.json()
    const status = body?.status
    const allowed: readonly string[] = ORDER_STATUSES

    if (typeof status !== 'string' || !allowed.includes(status)) {
      return new Response(JSON.stringify({ error: 'Nepoznat status narudžbe' }), {
        status: 400,
        headers: jsonHeaders(),
      })
    }

    const { data, error } = await supabaseAdmin
      .from('orders')
      .update({ status })
      .eq('id', id)
      .select()

    if (error) throw error

    return new Response(JSON.stringify(data[0]), {
      status: 200,
      headers: jsonHeaders(),
    })
  } catch (error) {
    console.error('Error updating order')
    return new Response(JSON.stringify({ error: 'Failed to update order' }), {
      status: 500,
      headers: jsonHeaders(),
    })
  }
}

// DELETE - Brisanje narudžbe
export const DELETE: APIRoute = async ({ params, request, cookies }) => {
  const denied = requireAdminMutation(request, cookies)
  if (denied) return denied

  try {
    const { id } = params

    const { error } = await supabaseAdmin.from('orders').delete().eq('id', id)

    if (error) throw error

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: jsonHeaders(),
    })
  } catch (error) {
    console.error('Error deleting order')
    return new Response(JSON.stringify({ error: 'Failed to delete order' }), {
      status: 500,
      headers: jsonHeaders(),
    })
  }
}


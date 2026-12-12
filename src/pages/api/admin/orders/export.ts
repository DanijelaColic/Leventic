import type { APIRoute } from 'astro'
import { requireAdmin } from '../../../../lib/adminAuth'
import { supabaseAdmin } from '../../../../lib/supabase'
import {
  csvEscape,
  iterateFilteredOrders,
  parseOrderListParams,
} from '../../../../lib/adminOrdersQuery'

const EXPORT_COLUMNS =
  'id,order_number,created_at,customer_name,customer_email,customer_phone,customer_address,customer_city,status,subtotal,shipping_cost,total'

/**
 * CSV export svih filtriranih narudžbi (batch range, bez podizanja globalnog limita).
 */
export const GET: APIRoute = async ({ cookies, url }) => {
  const denied = requireAdmin(cookies)
  if (denied) return denied

  try {
    const params = parseOrderListParams(url)
    const header = [
      'Broj narudžbe',
      'Datum',
      'Kupac',
      'Email',
      'Telefon',
      'Adresa',
      'Grad',
      'Status',
      'Podzbroj',
      'Dostava',
      'Ukupno',
    ].join(',')

    const lines: string[] = [header]
    let exported = 0

    for await (const batch of iterateFilteredOrders(
      supabaseAdmin,
      {
        status: params.status,
        q: params.q,
        sortField: params.sortField,
        sortDir: params.sortDir,
      },
      EXPORT_COLUMNS,
    )) {
      for (const order of batch) {
        lines.push(
          [
            csvEscape(order.order_number),
            csvEscape(
              new Date(String(order.created_at)).toLocaleString('hr-HR'),
            ),
            csvEscape(order.customer_name),
            csvEscape(order.customer_email),
            csvEscape(order.customer_phone),
            csvEscape(order.customer_address),
            csvEscape(order.customer_city),
            csvEscape(order.status),
            csvEscape(Number(order.subtotal || 0).toFixed(2)),
            csvEscape(Number(order.shipping_cost || 0).toFixed(2)),
            csvEscape(Number(order.total || 0).toFixed(2)),
          ].join(','),
        )
        exported += 1
      }
    }

    const filename = `narudzbe_${new Date().toISOString().split('T')[0]}.csv`
    const body = `\ufeff${lines.join('\n')}`

    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Export-Count': String(exported),
      },
    })
  } catch (error: unknown) {
    console.error('[admin/orders/export]', error)
    const message = error instanceof Error ? error.message : 'Unknown error'
    return new Response(
      JSON.stringify({ error: 'Greška pri exportu', details: message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    )
  }
}

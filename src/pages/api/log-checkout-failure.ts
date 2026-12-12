import type { APIRoute } from 'astro'
import { logCheckoutFailure } from '../../lib/checkoutOrder'
import { clientIp, enforceRateLimit } from '../../lib/rateLimit'
import { jsonHeaders } from '../../lib/httpSecurity'

/**
 * Klijent poziva kad checkout potpuno ne uspije (npr. mreža + localStorage).
 * Omogućuje adminu uvid u neuspjele pokušaje.
 */
export const POST: APIRoute = async ({ request, clientAddress }) => {
  const ip = clientIp(request, clientAddress)
  const limited = await enforceRateLimit(
    `checkout-log:${ip}`,
    20,
    15 * 60 * 1000,
    'Previše zahtjeva.',
  )
  if (limited) return limited

  try {
    const body = await request.json()
    const userAgent = request.headers.get('user-agent') || undefined

    await logCheckoutFailure({
      order_number: body.order_number,
      customer_email: body.customer_email,
      customer_name: body.customer_name,
      customer_phone: body.customer_phone,
      error_code: body.error_code || 'CLIENT_CHECKOUT_FAILED',
      error_message: body.error_message || 'Nepoznata greška na klijentu',
      error_details: body.error_details,
      // Bez potpunog request_payload s PII u logovima/DB ako nije nužno —
      // zadrži samo sažetak stavki bez kontakt podataka
      request_payload: body.request_payload
        ? {
            item_count: Array.isArray(body.request_payload.items)
              ? body.request_payload.items.length
              : undefined,
            total: body.request_payload.total,
          }
        : undefined,
      user_agent: userAgent,
    })

    return new Response(JSON.stringify({ logged: true }), {
      status: 200,
      headers: jsonHeaders(),
    })
  } catch {
    console.error('[log-checkout-failure] Error')
    return new Response(JSON.stringify({ logged: false }), {
      status: 500,
      headers: jsonHeaders(),
    })
  }
}

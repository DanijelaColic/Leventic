import type { APIRoute } from 'astro'
import {
  validateCheckoutPayload,
  logCheckoutFailure,
} from '../../../lib/checkoutOrder'
import { applyServerPricing } from '../../../lib/checkoutPricing'
import {
  createOrderIdempotent,
  normalizeIdempotencyKey,
} from '../../../lib/checkoutIdempotency'
import { createOrderAccessToken } from '../../../lib/orderAccess'
import { stripOrderPrefix } from '../../../utils/orderNumberFormat'
import { clientIp, enforceRateLimit } from '../../../lib/rateLimit'
import { jsonHeaders } from '../../../lib/httpSecurity'

const ORDER_WINDOW_MS = 15 * 60 * 1000
const ORDER_LIMIT = 10

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const ip = clientIp(request, clientAddress)
  const limited = await enforceRateLimit(
    `create-order:${ip}`,
    ORDER_LIMIT,
    ORDER_WINDOW_MS,
    'Previše narudžbi u kratkom vremenu. Pokušajte ponovno kasnije.',
  )
  if (limited) return limited

  const idempotencyKey = normalizeIdempotencyKey(
    request.headers.get('idempotency-key'),
  )
  if (!idempotencyKey) {
    return new Response(
      JSON.stringify({
        error: 'Nedostaje Idempotency-Key',
        code: 'MISSING_IDEMPOTENCY_KEY',
      }),
      { status: 400, headers: jsonHeaders() },
    )
  }

  const userAgent = request.headers.get('user-agent') || undefined

  let rawBody: unknown
  try {
    rawBody = await request.json()
  } catch {
    await logCheckoutFailure({
      error_code: 'INVALID_JSON',
      error_message: 'Request body nije valjani JSON',
      user_agent: userAgent,
    })
    return new Response(
      JSON.stringify({ error: 'Neispravan format zahtjeva' }),
      { status: 400, headers: jsonHeaders() },
    )
  }

  const validation = validateCheckoutPayload(rawBody)
  if (!validation.ok) {
    await logCheckoutFailure({
      error_code: 'VALIDATION_FAILED',
      error_message: validation.errors.join('; '),
      error_details: { errors: validation.errors },
      user_agent: userAgent,
    })
    return new Response(
      JSON.stringify({
        error: 'Validacija nije prošla',
        details: validation.errors,
      }),
      { status: 400, headers: jsonHeaders() },
    )
  }

  const priced = await applyServerPricing(validation.data)
  if (!priced.ok) {
    await logCheckoutFailure({
      customer_email: validation.data.customer_email,
      error_code: 'PRICE_VERIFICATION_FAILED',
      error_message: priced.errors.join('; '),
      error_details: { errors: priced.errors },
      user_agent: userAgent,
    })
    return new Response(
      JSON.stringify({
        error: 'Cijene nisu potvrđene',
        details: priced.errors,
        code: 'PRICE_VERIFICATION_FAILED',
      }),
      { status: 400, headers: jsonHeaders() },
    )
  }

  const order = priced.order
  const result = await createOrderIdempotent(idempotencyKey, order)

  if (!result.ok) {
    if (result.code === 'RPC_UNAVAILABLE') {
      return new Response(
        JSON.stringify({
          error:
            'Checkout privremeno nije dostupan. Migracija idempotency još nije primijenjena.',
          code: 'RPC_UNAVAILABLE',
        }),
        { status: 503, headers: jsonHeaders() },
      )
    }
    if (result.code === 'IDEMPOTENCY_KEY_REUSED_DIFFERENT_PAYLOAD') {
      return new Response(
        JSON.stringify({
          error: result.message,
          code: result.code,
        }),
        { status: 409, headers: jsonHeaders() },
      )
    }
    if (result.code === 'IDEMPOTENCY_IN_FLIGHT') {
      return new Response(
        JSON.stringify({
          error: result.message,
          code: result.code,
        }),
        { status: 409, headers: jsonHeaders() },
      )
    }

    await logCheckoutFailure({
      customer_email: order.customer_email,
      error_code: result.code,
      error_message: result.message,
      user_agent: userAgent,
    })

    return new Response(
      JSON.stringify({
        error: 'Narudžba nije spremljena',
        details: result.message,
        code: result.code,
      }),
      { status: 500, headers: jsonHeaders() },
    )
  }

  const saved = result.data
  const short = stripOrderPrefix(saved.order_number)
  const accessToken = createOrderAccessToken(short)

  // Bez PII i bez tokena u DB — token se računa ovdje za odgovor
  return new Response(
    JSON.stringify({
      id: saved.id,
      order_number: saved.order_number,
      subtotal: saved.subtotal,
      shipping_cost: saved.shipping_cost,
      total: saved.total,
      status: saved.status,
      access_token: accessToken,
      replayed: saved.replayed,
      email_sent: saved.email_sent,
      customer_email_sent: saved.customer_email_sent,
      admin_email_sent: saved.admin_email_sent,
    }),
    {
      status: saved.replayed ? 200 : 201,
      headers: jsonHeaders(
        saved.replayed ? { 'Idempotency-Replayed': '1' } : {},
      ),
    },
  )
}

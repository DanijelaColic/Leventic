import type { APIRoute } from 'astro'
import { supabaseAdmin } from '../../../lib/supabase'
import type { DbOrder } from '../../../lib/supabase'
import type { Order } from '../../../utils/orders'
import {
  orderAccessErrorMessage,
  verifyOrderAccessTokenDetailed,
} from '../../../lib/orderAccess'
import { stripOrderPrefix } from '../../../utils/orderNumberFormat'
import { jsonHeaders } from '../../../lib/httpSecurity'

// Helper function to convert DbOrder to Order format
function convertDbOrderToOrder(dbOrder: DbOrder): Order {
  const orderNumber = dbOrder.order_number.replace(/^ORD-/, '')

  const nameParts = dbOrder.customer_name?.trim().split(/\s+/) || []
  const firstName = nameParts[0] || ''
  const lastName = nameParts.slice(1).join(' ') || ''

  const items = dbOrder.items.map((item) => ({
    product: {
      id: item.productId,
      name: item.productName,
      price: item.price,
      image: '',
      unit: 'kom',
      emoji: '📦',
    },
    quantity: item.quantity,
    selectedWeight: item.variant,
  }))

  const statusMap: Record<string, Order['status']> = {
    pending: 'pending_payment',
    processing: 'processing',
    shipped: 'shipped',
    delivered: 'completed',
    cancelled: 'cancelled',
  }

  return {
    id: orderNumber,
    orderNumber: orderNumber,
    customer: {
      firstName,
      lastName,
      email: dbOrder.customer_email,
      phone: dbOrder.customer_phone,
      address: dbOrder.customer_address,
      city: dbOrder.customer_city,
      postalCode: dbOrder.customer_postal_code,
      country: 'Hrvatska',
    },
    items,
    subtotal: dbOrder.subtotal,
    shipping: dbOrder.shipping_cost,
    total: dbOrder.total,
    status: statusMap[dbOrder.status] || 'pending_payment',
    createdAt: dbOrder.created_at,
    paymentReference: orderNumber,
    deliveryMethod: dbOrder.notes?.includes('OSOBNO PREUZIMANJE')
      ? 'pickup'
      : 'delivery',
  }
}

function accessDenied(
  reason: 'missing' | 'invalid' | 'expired' | 'legacy_disabled',
): Response {
  const status = reason === 'expired' || reason === 'legacy_disabled' ? 410 : 404
  return new Response(
    JSON.stringify({
      error: orderAccessErrorMessage(reason),
      code:
        reason === 'expired'
          ? 'ORDER_LINK_EXPIRED'
          : reason === 'legacy_disabled'
            ? 'ORDER_LINK_LEGACY_DISABLED'
            : 'ORDER_ACCESS_DENIED',
    }),
    { status, headers: jsonHeaders() },
  )
}

function notFound(): Response {
  return new Response(JSON.stringify({ error: 'Order not found' }), {
    status: 404,
    headers: jsonHeaders(),
  })
}

export const GET: APIRoute = async ({ params, url }) => {
  try {
    const orderId = params.orderId
    const token = url.searchParams.get('t')

    if (!orderId) {
      return new Response(JSON.stringify({ error: 'Order ID is required' }), {
        status: 400,
        headers: jsonHeaders(),
      })
    }

    // Broj narudžbe je predvidiv — bez tajnog tokena ne vraćamo podatke.
    const access = verifyOrderAccessTokenDetailed(orderId, token)
    if (!access.ok) {
      return accessDenied(access.reason)
    }

    let dbOrder: DbOrder | null = null

    const { data: orderData1, error: error1 } = await supabaseAdmin
      .from('orders')
      .select('*')
      .eq('order_number', `ORD-${orderId}`)
      .single()

    if (!error1 && orderData1) {
      dbOrder = orderData1
    } else {
      const { data: orderData2, error: error2 } = await supabaseAdmin
        .from('orders')
        .select('*')
        .eq('order_number', orderId)
        .single()

      if (!error2 && orderData2) {
        dbOrder = orderData2
      } else {
        const { data: orderData3, error: error3 } = await supabaseAdmin
          .from('orders')
          .select('*')
          .eq('id', orderId)
          .single()

        if (!error3 && orderData3) {
          dbOrder = orderData3
        }
      }
    }

    if (!dbOrder) {
      return notFound()
    }

    // Token mora odgovarati stvarnom broju narudžbe, ne samo onome iz URL-a
    const bound = verifyOrderAccessTokenDetailed(
      stripOrderPrefix(dbOrder.order_number),
      token,
    )
    if (!bound.ok) {
      return accessDenied(bound.reason)
    }

    const order = convertDbOrderToOrder(dbOrder)

    return new Response(JSON.stringify(order), {
      status: 200,
      headers: jsonHeaders(),
    })
  } catch (error) {
    console.error('Error fetching order')
    return new Response(JSON.stringify({ error: 'Failed to fetch order' }), {
      status: 500,
      headers: jsonHeaders(),
    })
  }
}

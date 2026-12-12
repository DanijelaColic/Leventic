import { createHash } from 'node:crypto'
import type { CheckoutOrderPayload } from './checkoutOrder'

/**
 * Kanonski hash sadržaja narudžbe za idempotency.
 * Isti sadržaj → isti hash; promjena stavke/adrese/iznosa → drugi hash.
 */
export function canonicalCheckoutHash(order: CheckoutOrderPayload): string {
  const items = [...order.items]
    .map((item) => ({
      productId: item.productId,
      variant: item.variant || null,
      quantity: item.quantity,
      price: item.price,
      productName: item.productName,
    }))
    .sort((a, b) => {
      const left = `${a.productId}:${a.variant ?? ''}`
      const right = `${b.productId}:${b.variant ?? ''}`
      return left.localeCompare(right)
    })

  const canonical = {
    customer_name: order.customer_name,
    customer_email: order.customer_email,
    customer_phone: order.customer_phone,
    customer_address: order.customer_address,
    customer_city: order.customer_city,
    customer_postal_code: order.customer_postal_code,
    items,
    subtotal: order.subtotal,
    shipping_cost: order.shipping_cost,
    total: order.total,
    notes: order.notes || '',
    status: 'pending',
  }

  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}

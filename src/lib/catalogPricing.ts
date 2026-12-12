/**
 * Čista (bez DB) verzija obračuna za lokalne integracijske testove kataloga.
 * Ista pravila težine/cijene/dostave kao checkoutPricing + shipping.ts.
 */

import { products, type Product } from '../data/products'
import { parseCartProductId } from '../utils/cartProductId'
import { parseWeight } from '../utils/shipping'
import { roundMoney, type CheckoutOrderItem } from './checkoutOrder'
import { calculateShippingForWeight } from './checkoutPricing'

export type CatalogLine = {
  productId: string
  quantity: number
  variant?: string
}

function findProduct(id: string): Product | undefined {
  return products.find((p) => p.id === id)
}

function unitPriceAndWeight(
  product: Product,
  variant?: string,
): { price: number; weightKg: number } {
  if (variant && product.variants?.length) {
    const match = product.variants.find(
      (v) => v.weight.replace(/\s/g, '').toLowerCase() === variant.replace(/\s/g, '').toLowerCase(),
    )
    if (match) {
      return { price: roundMoney(match.price), weightKg: parseWeight(match.weight) }
    }
  }
  const fromName = product.name.match(/(\d+(?:\.\d+)?\s*(?:kg|g|gr))/i)
  const weightLabel = variant || fromName?.[1] || '1kg'
  return { price: roundMoney(product.price), weightKg: parseWeight(weightLabel) }
}

export function priceCatalogCart(
  lines: CatalogLine[],
  opts: { pickup?: boolean } = {},
): {
  items: CheckoutOrderItem[]
  subtotal: number
  shipping_cost: number
  total: number
  totalWeightKg: number
} {
  const items: CheckoutOrderItem[] = []
  let subtotal = 0
  let totalWeightKg = 0

  for (const line of lines) {
    const parsed = parseCartProductId(line.productId)
    const product = findProduct(line.productId) || findProduct(parsed.productId)
    if (!product) throw new Error(`Unknown product ${line.productId}`)
    const variant = line.variant || parsed.variant
    const { price, weightKg } = unitPriceAndWeight(product, variant)
    subtotal = roundMoney(subtotal + price * line.quantity)
    totalWeightKg += weightKg * line.quantity
    items.push({
      productId: parsed.productId,
      productName: product.name,
      variant,
      quantity: line.quantity,
      price,
    })
  }

  const shipping_cost = opts.pickup
    ? 0
    : calculateShippingForWeight(totalWeightKg)
  const total = roundMoney(subtotal + shipping_cost)
  return { items, subtotal, shipping_cost, total, totalWeightKg }
}

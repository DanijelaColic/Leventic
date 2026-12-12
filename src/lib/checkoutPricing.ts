/**
 * Server-side potvrda cijena, težine i dostave.
 * Financijski iznosi s klijenta se ne vjeruju — prepisuju se iz baze.
 */

import { supabaseAdmin, type DbProduct } from './supabase'
import {
  parseCartProductId,
  roundMoney,
  type CheckoutOrderItem,
  type CheckoutOrderPayload,
} from './checkoutOrder'
import { parseWeight } from '../utils/shipping'

type ShippingTier = { maxWeight: number; price: number }

const DEFAULT_TIERS: ShippingTier[] = [
  { maxWeight: 20, price: 6.0 },
  { maxWeight: 30, price: 7.5 },
]

function calculateOptimalShippingCost(
  totalWeightKg: number,
  price20kg: number,
  price30kg: number,
): number {
  if (totalWeightKg <= 0) return 0
  if (totalWeightKg <= 20) return price20kg
  if (totalWeightKg <= 30) return price30kg

  let totalCost = 0
  let remainingWeight = totalWeightKg
  const fullPackages30kg = Math.floor(remainingWeight / 30)
  totalCost += fullPackages30kg * price30kg
  remainingWeight -= fullPackages30kg * 30

  if (remainingWeight > 0) {
    totalCost += remainingWeight <= 20 ? price20kg : price30kg
  }
  return totalCost
}

/**
 * Ista shema kao /api/shipping-settings i admin SettingsManager:
 * settings.key = 'shipping_cost', value = { tiers: [...], free_above?: number }
 *
 * Napomena: free_above postoji u postavkama, ali ga ni klijentski shipping.ts
 * ni ovaj server path ne primjenjuju (0 = isključeno). Zadržavamo paritet.
 */
async function loadShippingTiers(): Promise<ShippingTier[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from('settings')
      .select('value')
      .eq('key', 'shipping_cost')
      .maybeSingle()

    if (error || !data?.value) return DEFAULT_TIERS

    const shippingCost = data.value as {
      tiers?: Array<{ maxWeight?: number; price?: number }>
    }
    const tiers = (shippingCost.tiers || [])
      .map((t) => ({
        maxWeight: Number(t.maxWeight),
        price: Number(t.price),
      }))
      .filter((t) => Number.isFinite(t.maxWeight) && Number.isFinite(t.price))
      .sort((a, b) => a.maxWeight - b.maxWeight)

    return tiers.length > 0 ? tiers : DEFAULT_TIERS
  } catch {
    return DEFAULT_TIERS
  }
}

/** Izvoz za lokalne sintetičke testove (ista formula kao shipping.ts). */
export function calculateShippingForWeight(
  totalWeightKg: number,
  price20kg = 6.0,
  price30kg = 7.5,
): number {
  return roundMoney(
    calculateOptimalShippingCost(totalWeightKg, price20kg, price30kg),
  )
}

function resolveUnitPrice(
  product: DbProduct,
  variant: string | undefined,
): { price: number; weightLabel: string } | null {
  if (variant && Array.isArray(product.variants) && product.variants.length > 0) {
    const match = product.variants.find(
      (v) =>
        String(v.weight).toLowerCase() === variant.toLowerCase() ||
        String(v.weight).replace(/\s/g, '').toLowerCase() ===
          variant.replace(/\s/g, '').toLowerCase(),
    )
    if (!match || !Number.isFinite(Number(match.price))) return null
    return { price: roundMoney(Number(match.price)), weightLabel: String(match.weight) }
  }

  if (!Number.isFinite(Number(product.price))) return null
  // Paritet s CartContext.getTotalWeight: varijanta → naziv → unit (ako je težina)
  const fromName = product.name.match(/(\d+(?:\.\d+)?\s*(?:kg|g|gr))/i)
  const unitLooksLikeWeight =
    product.unit && parseWeight(product.unit) > 0 ? product.unit : null
  return {
    price: roundMoney(Number(product.price)),
    weightLabel: variant || fromName?.[1] || unitLooksLikeWeight || '1kg',
  }
}

function isPickup(order: CheckoutOrderPayload): boolean {
  return Boolean(order.notes?.includes('OSOBNO PREUZIMANJE'))
}

export type PricingResult =
  | { ok: true; order: CheckoutOrderPayload; adjusted: boolean }
  | { ok: false; errors: string[] }

/**
 * Učitaj proizvode iz DB i preracunaj subtotal / shipping / total.
 */
export async function applyServerPricing(
  order: CheckoutOrderPayload,
): Promise<PricingResult> {
  const errors: string[] = []
  const ids = new Set<string>()
  for (const item of order.items) {
    const { productId } = parseCartProductId(item.productId)
    ids.add(productId)
    ids.add(item.productId)
  }

  const { data: products, error } = await supabaseAdmin
    .from('products')
    .select('id,name,price,unit,variants,available')
    .in('id', [...ids])

  if (error) {
    return { ok: false, errors: ['Nije moguće potvrditi cijene proizvoda'] }
  }

  const byId = new Map<string, DbProduct>(
    (products || []).map((p) => [String(p.id), p as DbProduct]),
  )

  const pricedItems: CheckoutOrderItem[] = []
  let subtotal = 0
  let totalWeightKg = 0

  for (let i = 0; i < order.items.length; i++) {
    const item = order.items[i]
    const parsed = parseCartProductId(item.productId)
    const product =
      byId.get(item.productId) ||
      byId.get(parsed.productId) ||
      null

    if (!product) {
      errors.push(`Stavka ${i + 1}: proizvod nije pronađen`)
      continue
    }
    if (product.available === false) {
      errors.push(`Stavka ${i + 1}: proizvod nije dostupan`)
      continue
    }

    const variant = item.variant || parsed.variant
    const resolved = resolveUnitPrice(product, variant)
    if (!resolved) {
      errors.push(`Stavka ${i + 1}: nevažeća cijena/varijanta`)
      continue
    }

    const line = roundMoney(resolved.price * item.quantity)
    subtotal = roundMoney(subtotal + line)
    totalWeightKg += parseWeight(resolved.weightLabel) * item.quantity

    pricedItems.push({
      productId: parsed.productId,
      productName: product.name || item.productName,
      variant,
      quantity: item.quantity,
      price: resolved.price,
    })
  }

  if (errors.length > 0) return { ok: false, errors }
  if (pricedItems.length === 0) {
    return { ok: false, errors: ['Košarica je prazna'] }
  }

  let shipping_cost = 0
  if (!isPickup(order)) {
    const tiers = await loadShippingTiers()
    const sorted = [...tiers].sort((a, b) => a.maxWeight - b.maxWeight)
    const tier20 = sorted.find((t) => t.maxWeight === 20) || { maxWeight: 20, price: 6.0 }
    const tier30 = sorted.find((t) => t.maxWeight === 30) || { maxWeight: 30, price: 7.5 }
    shipping_cost = roundMoney(
      calculateOptimalShippingCost(totalWeightKg, tier20.price, tier30.price),
    )
  }

  const total = roundMoney(subtotal + shipping_cost)
  const adjusted =
    order.subtotal !== subtotal ||
    order.shipping_cost !== shipping_cost ||
    order.total !== total ||
    order.items.some(
      (item, idx) =>
        item.price !== pricedItems[idx]?.price ||
        item.productName !== pricedItems[idx]?.productName,
    )

  return {
    ok: true,
    adjusted,
    order: {
      ...order,
      items: pricedItems,
      subtotal,
      shipping_cost,
      total,
    },
  }
}

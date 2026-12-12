import type { CartItem } from '../context/CartContext'
import type { Product } from '../data/products'
// Narudžbe ne koriste cookie consent provjeru jer su esencijalne funkcionalnosti za kupnju
export type { CartItem }

const MAX_STORED_ORDERS = 3
const ORDERS_STORAGE_KEY = 'eko-leventic-orders'

/** Spremi samo polja potrebna za prikaz potvrde / QR — bez emaila, telefona, adrese. */
function compactProduct(product: Product): Product {
  return {
    id: product.id,
    name: product.name,
    description: '',
    price: product.price,
    unit: product.unit || 'kom',
    emoji: product.emoji || '',
    image: product.image || '',
  }
}

function compactOrder(order: Order): Order {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    // Minimalni podaci za HUB3 QR (ime/prezime) — bez kontakt/adresnih PII
    customer: {
      firstName: order.customer.firstName,
      lastName: order.customer.lastName,
      email: '',
      phone: '',
      address: '',
      city: '',
      postalCode: '',
      country: order.customer.country || 'Hrvatska',
    },
    items: order.items.map((item) => ({
      quantity: item.quantity,
      product: compactProduct(item.product),
    })),
    subtotal: order.subtotal,
    shipping: order.shipping,
    total: order.total,
    status: order.status,
    createdAt: order.createdAt,
    paymentReference: order.paymentReference,
    deliveryMethod: order.deliveryMethod,
  }
}

export type OrderStatus = 'pending_payment' | 'processing' | 'shipped' | 'completed' | 'cancelled'

export type DeliveryMethod = 'delivery' | 'pickup'

export interface Order {
  id: string // Broj narudžbe (npr. 260714042)
  orderNumber: string // Isti kao id
  customer: {
    firstName: string
    lastName: string
    email: string
    phone: string
    address: string
    city: string
    postalCode: string
    country: string
  }
  items: CartItem[]
  subtotal: number
  shipping: number
  total: number
  status: OrderStatus
  createdAt: string // ISO date string
  paymentReference: string // Broj narudžbe kao payment reference
  deliveryMethod: DeliveryMethod // 'delivery' = dostava, 'pickup' = osobno preuzimanje
}

/**
 * @deprecated Broj narudžbe se generira server-side (YYMMDD + dnevni broj).
 * Ostavljeno samo za kompatibilnost sa starim kodom.
 */
export function generateOrderNumber(): string {
  throw new Error('generateOrderNumber() je zamijenjen server-side generatorom')
}

/**
 * Sprema narudžbu u localStorage (backup za prikaz potvrde).
 * Nikad ne baca grešku — checkout ne smije pasti zbog punog/blokiranog storagea.
 * @returns true ako je spremanje uspjelo
 */
export function saveOrder(order: Order): boolean {
  try {
    const orders = getOrders()
    const compact = compactOrder(order)
    const existingIndex = orders.findIndex((o) => o.id === order.id)

    if (existingIndex >= 0) {
      orders[existingIndex] = compact
    } else {
      orders.push(compact)
    }

    const trimmed = orders.slice(-MAX_STORED_ORDERS).map(compactOrder)
    localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(trimmed))
    return true
  } catch (error) {
    console.warn('saveOrder failed, retrying with only current order')
    try {
      localStorage.setItem(
        ORDERS_STORAGE_KEY,
        JSON.stringify([compactOrder(order)]),
      )
      return true
    } catch {
      console.warn('saveOrder completely failed (non-critical)')
      return false
    }
  }
}

/**
 * Dohvaća sve narudžbe iz localStorage
 */
export function getOrders(): Order[] {
  const saved = localStorage.getItem(ORDERS_STORAGE_KEY)
  if (!saved) return []
  try {
    return JSON.parse(saved)
  } catch {
    return []
  }
}

/**
 * Dohvaća narudžbu po ID-u
 * Radi s oba formata - s # i bez # (za kompatibilnost sa starim narudžbama)
 */
export function getOrderById(orderId: string): Order | null {
  const orders = getOrders()

  let order = orders.find((o) => o.id === orderId)

  if (!order && !orderId.startsWith('#')) {
    order = orders.find((o) => o.id === `#${orderId}`)
  }

  if (!order && orderId.startsWith('#')) {
    order = orders.find((o) => o.id === orderId.substring(1))
  }

  return order || null
}

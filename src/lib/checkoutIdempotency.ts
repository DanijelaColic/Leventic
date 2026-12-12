/**
 * Checkout idempotency — preferira atomski Supabase RPC.
 * Bez migracije: lokalni simulator nije produkcijski path (API vraća 503/fallback poruku).
 */

import { supabaseAdmin } from './supabase'
import type { CheckoutOrderPayload } from './checkoutOrder'
import { canonicalCheckoutHash } from './checkoutRequestHash'

export type IdempotentOrderResult = {
  replayed: boolean
  email_sent: boolean
  customer_email_sent: boolean
  admin_email_sent: boolean
  id: string
  order_number: string
  subtotal: number
  shipping_cost: number
  total: number
  status: string
}

export function normalizeIdempotencyKey(
  value: string | null | undefined,
): string | null {
  if (!value) return null
  const key = value.trim().slice(0, 128)
  if (!/^[A-Za-z0-9._:-]+$/.test(key)) return null
  if (key.length < 8) return null
  return key
}

export { canonicalCheckoutHash }

export type CreateIdempotentOrderOutcome =
  | { ok: true; data: IdempotentOrderResult }
  | {
      ok: false
      code:
        | 'IDEMPOTENCY_KEY_REUSED_DIFFERENT_PAYLOAD'
        | 'IDEMPOTENCY_IN_FLIGHT'
        | 'RPC_UNAVAILABLE'
        | 'DATABASE_ERROR'
      message: string
    }

/**
 * Atomski insert narudžbe + idempotency zapis (Postgres transakcija u RPC-u).
 */
export async function createOrderIdempotent(
  idempotencyKey: string,
  order: CheckoutOrderPayload,
): Promise<CreateIdempotentOrderOutcome> {
  const requestHash = canonicalCheckoutHash(order)

  const { data, error } = await supabaseAdmin.rpc('create_order_idempotent', {
    p_idempotency_key: idempotencyKey,
    p_request_hash: requestHash,
    p_order: {
      customer_name: order.customer_name,
      customer_email: order.customer_email,
      customer_phone: order.customer_phone,
      customer_address: order.customer_address,
      customer_city: order.customer_city,
      customer_postal_code: order.customer_postal_code,
      items: order.items,
      subtotal: order.subtotal,
      shipping_cost: order.shipping_cost,
      total: order.total,
      status: order.status || 'pending',
      notes: order.notes || null,
    },
  })

  if (error) {
    const msg = error.message || ''
    if (msg.includes('IDEMPOTENCY_KEY_REUSED_DIFFERENT_PAYLOAD')) {
      return {
        ok: false,
        code: 'IDEMPOTENCY_KEY_REUSED_DIFFERENT_PAYLOAD',
        message: 'Idempotency ključ je već iskorišten za drugačiju narudžbu.',
      }
    }
    if (msg.includes('IDEMPOTENCY_IN_FLIGHT')) {
      return {
        ok: false,
        code: 'IDEMPOTENCY_IN_FLIGHT',
        message: 'Narudžba se već obrađuje. Pričekajte trenutak.',
      }
    }
    // Funkcija još ne postoji (migracija nije primijenjena)
    if (
      error.code === 'PGRST202' ||
      /could not find|does not exist|schema cache/i.test(msg)
    ) {
      return {
        ok: false,
        code: 'RPC_UNAVAILABLE',
        message: 'Idempotency RPC nije dostupan (migracija nije primijenjena).',
      }
    }
    return { ok: false, code: 'DATABASE_ERROR', message: msg || 'Database error' }
  }

  const row = data as IdempotentOrderResult
  if (!row?.order_number) {
    return {
      ok: false,
      code: 'DATABASE_ERROR',
      message: 'RPC nije vratio broj narudžbe',
    }
  }

  return {
    ok: true,
    data: {
      replayed: Boolean(row.replayed),
      email_sent: Boolean(row.email_sent),
      customer_email_sent: Boolean(row.customer_email_sent),
      admin_email_sent: Boolean(row.admin_email_sent),
      id: String(row.id),
      order_number: String(row.order_number),
      subtotal: Number(row.subtotal),
      shipping_cost: Number(row.shipping_cost),
      total: Number(row.total),
      status: String(row.status || 'pending'),
    },
  }
}

/** RPC jsonb { updated } — Boolean(data) bi bio true i za {updated:false}. */
export function isMarkCheckoutEmailUpdated(data: unknown): boolean {
  return Boolean(
    data &&
      typeof data === 'object' &&
      (data as { updated?: unknown }).updated === true,
  )
}

export async function markCheckoutEmailSent(params: {
  idempotencyKey?: string | null
  orderNumber?: string | null
  channel?: 'customer' | 'admin' | 'both'
}): Promise<boolean> {
  const { error, data } = await supabaseAdmin.rpc('mark_checkout_email_sent', {
    p_idempotency_key: params.idempotencyKey || null,
    p_order_number: params.orderNumber || null,
    p_channel: params.channel || 'both',
  })
  if (error) {
    console.error('[idempotency] mark_checkout_email_sent failed')
    return false
  }
  return isMarkCheckoutEmailUpdated(data)
}

export async function getCheckoutEmailStatus(orderNumber: string): Promise<{
  customer_email_sent: boolean
  admin_email_sent: boolean
  email_sent: boolean
  idempotency_key: string | null
} | null> {
  const { data, error } = await supabaseAdmin
    .from('checkout_idempotency')
    .select(
      'customer_email_sent, admin_email_sent, email_sent, idempotency_key',
    )
    .eq('order_number', orderNumber)
    .maybeSingle()

  if (error || !data) return null
  return {
    customer_email_sent: Boolean(data.customer_email_sent),
    admin_email_sent: Boolean(data.admin_email_sent),
    email_sent: Boolean(data.email_sent),
    idempotency_key: data.idempotency_key || null,
  }
}

/** Lokalni simulator RPC logike za unit testove (nije produkcijski path). */
type SimRow = {
  request_hash: string
  status: 'pending' | 'completed'
  order_id: string
  order_number: string
  /** Stvarni status narudžbe (zrcalo orders.status) */
  order_status: string
  subtotal: number
  shipping_cost: number
  total: number
  email_sent: boolean
  customer_email_sent: boolean
  admin_email_sent: boolean
}

export type SimulateMarkEmailResult = {
  updated: boolean
  customer_email_sent?: boolean
  admin_email_sent?: boolean
  email_sent?: boolean
  error?: string
}

const simStore = new Map<string, SimRow>()
let simCounter = 0

export function __resetIdempotencySimulatorForTests() {
  simStore.clear()
  simCounter = 0
}

export function simulateCreateOrderIdempotent(
  key: string,
  requestHash: string,
  order: Pick<CheckoutOrderPayload, 'subtotal' | 'shipping_cost' | 'total'>,
): CreateIdempotentOrderOutcome {
  const existing = simStore.get(key)
  if (existing?.status === 'completed') {
    if (existing.request_hash !== requestHash) {
      return {
        ok: false,
        code: 'IDEMPOTENCY_KEY_REUSED_DIFFERENT_PAYLOAD',
        message: 'different payload',
      }
    }
    return {
      ok: true,
      data: {
        replayed: true,
        email_sent: existing.email_sent,
        customer_email_sent: existing.customer_email_sent,
        admin_email_sent: existing.admin_email_sent,
        id: existing.order_id,
        order_number: existing.order_number,
        subtotal: existing.subtotal,
        shipping_cost: existing.shipping_cost,
        total: existing.total,
        status: existing.order_status,
      },
    }
  }

  if (existing?.status === 'pending') {
    return {
      ok: false,
      code: 'IDEMPOTENCY_IN_FLIGHT',
      message: 'in flight',
    }
  }

  simCounter += 1
  const orderNumber = `ORD-SYNTH${String(simCounter).padStart(3, '0')}`
  const id = `00000000-0000-4000-8000-${String(simCounter).padStart(12, '0')}`
  const row: SimRow = {
    request_hash: requestHash,
    status: 'completed',
    order_id: id,
    order_number: orderNumber,
    order_status: 'pending',
    subtotal: order.subtotal,
    shipping_cost: order.shipping_cost,
    total: order.total,
    email_sent: false,
    customer_email_sent: false,
    admin_email_sent: false,
  }
  simStore.set(key, row)
  return {
    ok: true,
    data: {
      replayed: false,
      email_sent: false,
      customer_email_sent: false,
      admin_email_sent: false,
      id,
      order_number: orderNumber,
      subtotal: order.subtotal,
      shipping_cost: order.shipping_cost,
      total: order.total,
      status: 'pending',
    },
  }
}

/** Zrcali mark_checkout_email_sent identifikacijska pravila. */
export function simulateMarkCheckoutEmailSent(params: {
  idempotencyKey?: string | null
  orderNumber?: string | null
  channel?: string | null
}): SimulateMarkEmailResult {
  const channel = String(params.channel ?? 'both')
    .trim()
    .toLowerCase()
  if (!['customer', 'admin', 'both'].includes(channel)) {
    return { updated: false, error: 'invalid_channel' }
  }

  const key = params.idempotencyKey?.trim() || null
  const orderNumber = params.orderNumber?.trim() || null
  if (!key && !orderNumber) {
    return { updated: false, error: 'missing_identifier' }
  }

  let row: SimRow | undefined

  if (key && orderNumber) {
    const byKey = simStore.get(key)
    if (
      !byKey ||
      byKey.status !== 'completed' ||
      byKey.order_number !== orderNumber
    ) {
      return { updated: false }
    }
    row = byKey
  } else if (key) {
    const byKey = simStore.get(key)
    if (!byKey || byKey.status !== 'completed') return { updated: false }
    row = byKey
  } else {
    const matches = [...simStore.values()].filter(
      (r) => r.status === 'completed' && r.order_number === orderNumber,
    )
    if (matches.length !== 1) return { updated: false }
    row = matches[0]
  }

  if (channel === 'customer' || channel === 'both') row.customer_email_sent = true
  if (channel === 'admin' || channel === 'both') row.admin_email_sent = true
  row.email_sent = row.customer_email_sent && row.admin_email_sent

  return {
    updated: true,
    customer_email_sent: row.customer_email_sent,
    admin_email_sent: row.admin_email_sent,
    email_sent: row.email_sent,
  }
}

export function simulateMarkEmailSent(
  key: string,
  channel: 'customer' | 'admin' | 'both' = 'both',
) {
  simulateMarkCheckoutEmailSent({ idempotencyKey: key, channel })
}

export function simulateSetOrderStatus(key: string, orderStatus: string) {
  const row = simStore.get(key)
  if (row) row.order_status = orderStatus
}

export function simulateBeginPending(key: string, requestHash: string) {
  simStore.set(key, {
    request_hash: requestHash,
    status: 'pending',
    order_id: '',
    order_number: '',
    order_status: 'pending',
    subtotal: 0,
    shipping_cost: 0,
    total: 0,
    email_sent: false,
    customer_email_sent: false,
    admin_email_sent: false,
  })
}

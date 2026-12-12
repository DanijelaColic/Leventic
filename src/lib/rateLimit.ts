/**
 * Rate limiting: in-memory (brzo, jedna Vercel instanca) + opcionalno
 * Supabase `rate_limit_buckets` (trajno preko više instanci).
 *
 * Migracija (samo pripremljena, ne primjenjuje se ovdje):
 * supabase/migrations/20260328120000_rate_limits.sql
 *
 * Dok tablica nije na produkciji, enforceRateLimit pada na memoriju.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

type Bucket = { count: number; resetAt: number }

const buckets = new Map<string, Bucket>()

function pruneExpired(now: number) {
  if (buckets.size < 500) return
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key)
  }
}

/** Je li ključ već prešao limit. Ne povećava brojač. */
export function rateLimitStatus(
  key: string,
  limit: number,
  windowMs: number,
): { limited: false } | { limited: true; retryAfterSec: number } {
  const now = Date.now()
  pruneExpired(now)
  const bucket = buckets.get(key)
  if (!bucket || bucket.resetAt <= now || bucket.count < limit) {
    return { limited: false }
  }
  return {
    limited: true,
    retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
  }
}

/** Zabilježi jedan pokušaj unutar prozora. */
export function recordRateLimitHit(key: string, windowMs: number) {
  const now = Date.now()
  const bucket = buckets.get(key)
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return
  }
  bucket.count += 1
}

export function resetRateLimit(key: string) {
  buckets.delete(key)
}

export function clientIp(
  request: Request,
  clientAddress?: string | null,
): string {
  if (clientAddress) return clientAddress
  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) return forwarded.split(',')[0]?.trim() || 'unknown'
  return request.headers.get('x-real-ip') || 'unknown'
}

export function tooManyRequests(
  retryAfterSec: number,
  message: string,
): Response {
  return new Response(JSON.stringify({ error: message }), {
    status: 429,
    headers: {
      'Content-Type': 'application/json',
      'Retry-After': String(retryAfterSec),
      'Cache-Control': 'no-store',
    },
  })
}

function getAdminClient(): SupabaseClient | null {
  const url = import.meta.env.PUBLIC_SUPABASE_URL
  const key = import.meta.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

async function checkDurable(
  key: string,
  limit: number,
  windowMs: number,
): Promise<{ allowed: boolean; retryAfterSec: number } | null> {
  const supabase = getAdminClient()
  if (!supabase) return null

  const now = Date.now()
  const windowStartIso = new Date(now - (now % windowMs)).toISOString()

  try {
    const { data: existing, error: readErr } = await supabase
      .from('rate_limit_buckets')
      .select('count, window_start')
      .eq('bucket_key', key)
      .maybeSingle()

    if (readErr) return null

    if (!existing) {
      const { error: insertErr } = await supabase
        .from('rate_limit_buckets')
        .insert({
          bucket_key: key,
          count: 1,
          window_start: windowStartIso,
          updated_at: new Date().toISOString(),
        })
      if (insertErr) return null
      return { allowed: true, retryAfterSec: 0 }
    }

    const existingStart = new Date(existing.window_start).getTime()
    const sameWindow = Number.isFinite(existingStart) && now - existingStart < windowMs

    if (!sameWindow) {
      const { error: resetErr } = await supabase
        .from('rate_limit_buckets')
        .update({
          count: 1,
          window_start: windowStartIso,
          updated_at: new Date().toISOString(),
        })
        .eq('bucket_key', key)
      if (resetErr) return null
      return { allowed: true, retryAfterSec: 0 }
    }

    if (existing.count >= limit) {
      const retryAfterSec = Math.ceil((existingStart + windowMs - now) / 1000)
      return { allowed: false, retryAfterSec: Math.max(1, retryAfterSec) }
    }

    const { error: bumpErr } = await supabase
      .from('rate_limit_buckets')
      .update({
        count: existing.count + 1,
        updated_at: new Date().toISOString(),
      })
      .eq('bucket_key', key)
      .eq('count', existing.count)

    if (bumpErr) return null
    return { allowed: true, retryAfterSec: 0 }
  } catch {
    return null
  }
}

/**
 * Samo provjera (bez povećanja brojača) — memory + durable read.
 * Durable read koristi isti checkDurable path samo ako želimo atomic;
 * ovdje: memory status + opcionalni durable peek.
 */
export async function isRateLimited(
  key: string,
  limit: number,
  windowMs: number,
): Promise<{ limited: false } | { limited: true; retryAfterSec: number }> {
  const mem = rateLimitStatus(key, limit, windowMs)
  if (mem.limited) return mem

  const supabase = getAdminClient()
  if (!supabase) return { limited: false }

  try {
    const { data, error } = await supabase
      .from('rate_limit_buckets')
      .select('count, window_start')
      .eq('bucket_key', key)
      .maybeSingle()
    if (error || !data) return { limited: false }

    const now = Date.now()
    const start = new Date(data.window_start).getTime()
    if (!Number.isFinite(start) || now - start >= windowMs) return { limited: false }
    if (data.count >= limit) {
      return {
        limited: true,
        retryAfterSec: Math.max(1, Math.ceil((start + windowMs - now) / 1000)),
      }
    }
    return { limited: false }
  } catch {
    return { limited: false }
  }
}

/** Zabilježi hit u memoriji i (ako postoji) u Supabase. */
export async function hitRateLimit(key: string, limit: number, windowMs: number) {
  recordRateLimitHit(key, windowMs)
  await checkDurable(key, limit, windowMs)
}

/**
 * Preferirani API za endpointе gdje svaki zahtjev troši kvotu (checkout, kontakt, email).
 * Vrati 429 Response ili null ako je dopušteno (i hit je zabilježen).
 */
export async function enforceRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  message = 'Previše pokušaja. Pokušajte ponovno kasnije.',
): Promise<Response | null> {
  const durable = await checkDurable(key, limit, windowMs)
  if (durable) {
    if (durable.allowed) {
      recordRateLimitHit(key, windowMs)
      return null
    }
    return tooManyRequests(durable.retryAfterSec, message)
  }

  const status = rateLimitStatus(key, limit, windowMs)
  if (status.limited) {
    return tooManyRequests(status.retryAfterSec, message)
  }
  recordRateLimitHit(key, windowMs)
  return null
}

/** Samo za testove. */
export function __resetRateLimitMemoryForTests() {
  buckets.clear()
}

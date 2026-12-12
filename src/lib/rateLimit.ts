type Bucket = {
  count: number
  resetAt: number
}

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

export function clientIp(request: Request, clientAddress?: string | null): string {
  if (clientAddress) return clientAddress
  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) return forwarded.split(',')[0]?.trim() || 'unknown'
  return 'unknown'
}

export function tooManyRequests(retryAfterSec: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status: 429,
    headers: {
      'Content-Type': 'application/json',
      'Retry-After': String(retryAfterSec),
    },
  })
}

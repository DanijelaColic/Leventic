/** Cache-Control za osjetljive API odgovore. */
export const NO_STORE = 'no-store, no-cache, must-revalidate, private'

export function jsonHeaders(extra: Record<string, string> = {}): HeadersInit {
  return {
    'Content-Type': 'application/json',
    'Cache-Control': NO_STORE,
    ...extra,
  }
}

export function withNoStore(init: ResponseInit = {}): ResponseInit {
  const headers = new Headers(init.headers)
  if (!headers.has('Cache-Control')) {
    headers.set('Cache-Control', NO_STORE)
  }
  return { ...init, headers }
}

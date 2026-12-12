import type { APIRoute } from 'astro'
import { clearAdminCookie } from '../../../lib/adminAuth'
import { requireAllowedOrigin } from '../../../lib/csrf'
import { jsonHeaders } from '../../../lib/httpSecurity'

export const POST: APIRoute = async ({ request, cookies }) => {
  const csrf = requireAllowedOrigin(request)
  if (csrf) return csrf

  clearAdminCookie(cookies)
  return new Response(JSON.stringify({ success: true }), {
    status: 200,
    headers: jsonHeaders(),
  })
}

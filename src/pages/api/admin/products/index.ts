import type { APIRoute } from 'astro'
import { requireAdmin, requireAdminMutation } from '../../../../lib/adminAuth'
import { supabaseAdmin } from '../../../../lib/supabase'

// GET - Dohvaćanje svih proizvoda
export const GET: APIRoute = async ({ cookies }) => {
  const denied = requireAdmin(cookies)
  if (denied) return denied

  try {
    // Provjeri da li su Supabase kredencijali postavljeni
    const supabaseUrl = import.meta.env.PUBLIC_SUPABASE_URL
    const serviceRoleKey = import.meta.env.SUPABASE_SERVICE_ROLE_KEY

    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(
        JSON.stringify({
          error: 'Supabase nije konfiguriran. Provjerite .env fajl sa PUBLIC_SUPABASE_URL i SUPABASE_SERVICE_ROLE_KEY',
        }),
        {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }
      )
    }

    const { data, error } = await supabaseAdmin
      .from('products')
      .select('*')
      .order('id')

    if (error) throw error

    return new Response(JSON.stringify(data || []), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (error: any) {
    console.error('Error fetching products:', error)
    
    // Detaljnija greška za debugging
    const errorMessage = error?.message || 'Nepoznata greška'
    const isNetworkError = errorMessage.includes('ENOTFOUND') || errorMessage.includes('fetch failed')
    
    return new Response(
      JSON.stringify({
        error: isNetworkError
          ? 'Ne mogu se povezati na Supabase. Provjerite da li je PUBLIC_SUPABASE_URL ispravan u .env fajlu.'
          : `Greška pri dohvaćanju proizvoda: ${errorMessage}`,
      }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }
    )
  }
}

// POST - Dodavanje novog proizvoda
export const POST: APIRoute = async ({ request, cookies }) => {
  const denied = requireAdminMutation(request, cookies)
  if (denied) return denied

  try {
    const product = await request.json()

    // Generiraj ID ako ne postoji
    if (!product.id) {
      product.id = Date.now().toString()
    }

    const { data, error } = await supabaseAdmin
      .from('products')
      .insert([product])
      .select()

    if (error) throw error

    return new Response(JSON.stringify(data[0]), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (error) {
    console.error('Error creating product:', error)
    return new Response(JSON.stringify({ error: 'Failed to create product' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}


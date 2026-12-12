import { Resend } from 'resend'
import type { APIRoute } from 'astro'
import {
  CONTACT_EMAIL,
  RESEND_FROM_CONTACT,
  validatedReplyTo,
} from '../../lib/siteContact'
import { escapeHtml } from '../../lib/escapeHtml'
import { clientIp, enforceRateLimit } from '../../lib/rateLimit'
import { jsonHeaders } from '../../lib/httpSecurity'

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const ip = clientIp(request, clientAddress)
  const windowMs = 15 * 60 * 1000
  const limited = await enforceRateLimit(
    `contact:${ip}`,
    5,
    windowMs,
    'Previše poruka. Pokušajte ponovno kasnije.',
  )
  if (limited) return limited

  try {
    // Provjeri da li je API key postavljen
    const apiKey = import.meta.env.RESEND_API_KEY
    if (!apiKey) {
      console.error('RESEND_API_KEY is not configured!')
      return new Response(
        JSON.stringify({
          error: 'Email service not configured',
          details: 'RESEND_API_KEY environment variable is missing. Please configure it in Vercel dashboard.',
        }),
        { status: 500, headers: jsonHeaders() },
      )
    }

    const resend = new Resend(apiKey)

    // Parsiranje request body-ja - jednostavno kao u send-order-confirmation.ts
    let body
    try {
      body = await request.json()
    } catch {
      return new Response(JSON.stringify({ error: 'Neispravan format zahtjeva' }), {
        status: 400,
        headers: jsonHeaders(),
      })
    }

    // Validacija podataka
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const email = typeof body.email === 'string' ? body.email.trim() : ''
    const subject = typeof body.subject === 'string' ? body.subject.trim() : ''
    const message = typeof body.message === 'string' ? body.message.trim() : ''

    if (!name || !email || !message) {
      return new Response(
        JSON.stringify({ error: 'Missing required fields' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    }

    if (name.length > 200 || email.length > 200 || subject.length > 200 || message.length > 5000) {
      return new Response(
        JSON.stringify({ error: 'Poruka je predugačka' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    }

    const submitterReplyTo = validatedReplyTo(email)
    if (!submitterReplyTo) {
      return new Response(
        JSON.stringify({
          error: 'Invalid email',
          details: 'Molimo unesite valjanu email adresu.',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    }

    const emailSubject = subject || 'Kontakt sa web stranice - Eko Leventić'
    const emailHtml = generateContactEmailHtml(name, email, subject, message)

    let resendResponse
    try {
      resendResponse = await resend.emails.send({
        from: RESEND_FROM_CONTACT, // Verificirana domena – ne Gmail
        to: CONTACT_EMAIL,
        replyTo: submitterReplyTo,
        subject: emailSubject,
        html: emailHtml,
      })
    } catch {
      console.error('Resend API call failed')
      return new Response(
        JSON.stringify({ error: 'Poruka nije poslana. Pokušajte ponovno.' }),
        { status: 500, headers: jsonHeaders() },
      )
    }

    const { data, error } = resendResponse || {}

    if (error) {
      console.error('Resend error')
      return new Response(
        JSON.stringify({ error: 'Poruka nije poslana. Pokušajte ponovno.' }),
        { status: 500, headers: jsonHeaders() },
      )
    }

    return new Response(
      JSON.stringify({ success: true, messageId: data?.id }),
      { status: 200, headers: jsonHeaders() },
    )
  } catch {
    console.error('Contact form API error')
    return new Response(
      JSON.stringify({ error: 'Poruka nije poslana. Pokušajte ponovno.' }),
      { status: 500, headers: jsonHeaders() },
    )
  }
}

function generateContactEmailHtml(
  name: string,
  email: string,
  subject: string | null,
  message: string
): string {
  const emailSubject = subject || 'Kontakt sa web stranice'

  return `
<!DOCTYPE html>
<html lang="hr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${emailSubject}</title>
</head>
<body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
  <div style="background-color: #eff6ff; border: 2px solid #3b82f6; border-radius: 8px; padding: 20px; margin-bottom: 30px;">
    <h1 style="color: #1e40af; margin: 0;">Nova poruka s web stranice</h1>
    <p style="margin: 10px 0 0 0; color: #1e3a8a;">Eko Leventić - Kontakt obrazac</p>
  </div>

  <div style="background-color: #f9fafb; padding: 20px; border-radius: 8px; margin-bottom: 20px;">
    <h2 style="color: #1f2937; margin-top: 0; border-bottom: 2px solid #e5e7eb; padding-bottom: 10px;">Podaci pošiljatelja</h2>
    <p style="margin: 10px 0;"><strong>Ime i prezime:</strong> ${escapeHtml(name)}</p>
    <p style="margin: 10px 0;"><strong>Email:</strong> <a href="mailto:${escapeHtml(email)}" style="color: #2563eb;">${escapeHtml(email)}</a></p>
    ${subject ? `<p style="margin: 10px 0;"><strong>Predmet:</strong> ${escapeHtml(subject)}</p>` : ''}
  </div>

  <div style="background-color: #ffffff; border: 1px solid #e5e7eb; padding: 20px; border-radius: 8px;">
    <h2 style="color: #1f2937; margin-top: 0; border-bottom: 2px solid #e5e7eb; padding-bottom: 10px;">Poruka</h2>
    <p style="white-space: pre-wrap; margin: 0;">${escapeHtml(message)}</p>
  </div>

  <div style="margin-top: 30px; padding-top: 20px; border-top: 2px solid #e5e7eb; color: #6b7280; font-size: 14px;">
    <p style="margin: 0;">Ova poruka je poslana s kontakt obrasca na web stranici Eko Leventić.</p>
    <p style="margin: 5px 0 0 0;">Za odgovor, kliknite na email adresu pošiljatelja iznad.</p>
  </div>
</body>
</html>
  `.trim()
}


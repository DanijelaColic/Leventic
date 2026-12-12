/**
 * Centralna kontakt konfiguracija.
 * CONTACT_EMAIL – javni kontakt + primatelj admin/kontakt obavijesti.
 * RESEND_FROM_EMAIL – samo Resend "from" (verificirana domena); nikad Gmail.
 */
export const CONTACT_EMAIL = 'leventic.mario@gmail.com'

/** Verificirana Resend pošiljatelj adresa – ne koristiti kao to/fallback. */
export const RESEND_FROM_EMAIL = 'info@eko-leventic.hr'

export const RESEND_FROM_ORDERS = `Eko Leventić <${RESEND_FROM_EMAIL}>`
export const RESEND_FROM_CONTACT = `Eko Leventić Web <${RESEND_FROM_EMAIL}>`

export const contactMailtoHref = `mailto:${CONTACT_EMAIL}`

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Vrati validiran email ili null (za replyTo). */
export function validatedReplyTo(email: unknown): string | undefined {
  if (typeof email !== 'string') return undefined
  const trimmed = email.trim().toLowerCase()
  return EMAIL_RE.test(trimmed) ? trimmed : undefined
}

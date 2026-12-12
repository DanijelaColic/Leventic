/// <reference path="../.astro/types.d.ts" />
/// <reference types="astro/client" />

interface ImportMetaEnv {
  readonly RESEND_API_KEY: string
  readonly PUBLIC_SUPABASE_URL: string
  readonly PUBLIC_SUPABASE_ANON_KEY: string
  readonly SUPABASE_SERVICE_ROLE_KEY: string
  readonly ADMIN_PASSWORD: string
  readonly ADMIN_SESSION_SECRET: string
  readonly ALLOWED_ADMIN_ORIGINS?: string
  readonly ORDER_ACCESS_TTL_DAYS?: string
  readonly ORDER_ACCESS_ALLOW_LEGACY?: string
  readonly ORDER_ACCESS_LEGACY_UNTIL?: string
  readonly PUBLIC_TURNSTILE_SITE_KEY?: string
  readonly TURNSTILE_SECRET_KEY?: string
  readonly CRON_SECRET?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

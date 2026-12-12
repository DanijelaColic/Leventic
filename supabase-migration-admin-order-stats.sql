-- =============================================================================
-- Admin order stats RPC
-- =============================================================================
-- Ne pokreći automatski na produkciji — ručno u SQL Editoru kad ste spremni.
--
-- Aplikacija (/api/admin/orders/stats) šalje kalendarske granice Europe/Zagreb:
--   p_today_start  = danas 00:00
--   p_week_start   = ponedjeljak 00:00 (tekući tjedan)
--   p_month_start  = 1. dan mjeseca 00:00
--
-- Ova funkcija SAMO agregira (count/sum). Ne čita ni ne vraća PII stupce.
-- Ne mijenja retke u orders. Ne dira RLS politike.
--
-- Idempotentno: CREATE OR REPLACE + REVOKE/GRANT mogu se ponoviti.
-- SECURITY INVOKER: poštuje RLS; service_role i dalje zaobilazi RLS.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.admin_order_stats(
  p_today_start timestamptz,
  p_week_start timestamptz,
  p_month_start timestamptz
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'total', count(*)::int,
    'today', count(*) FILTER (WHERE created_at >= p_today_start)::int,
    'thisWeek', count(*) FILTER (WHERE created_at >= p_week_start)::int,
    'thisMonth', count(*) FILTER (WHERE created_at >= p_month_start)::int,
    'totalValue', coalesce(sum(total), 0),
    'todayValue', coalesce(sum(total) FILTER (WHERE created_at >= p_today_start), 0),
    'weekValue', coalesce(sum(total) FILTER (WHERE created_at >= p_week_start), 0),
    'monthValue', coalesce(sum(total) FILTER (WHERE created_at >= p_month_start), 0),
    'statusCounts', jsonb_build_object(
      'pending', count(*) FILTER (WHERE status = 'pending')::int,
      'processing', count(*) FILTER (WHERE status = 'processing')::int,
      'shipped', count(*) FILTER (WHERE status = 'shipped')::int,
      'delivered', count(*) FILTER (WHERE status = 'delivered')::int,
      'cancelled', count(*) FILTER (WHERE status = 'cancelled')::int
    )
  )
  FROM public.orders;
$$;

REVOKE ALL ON FUNCTION public.admin_order_stats(timestamptz, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_order_stats(timestamptz, timestamptz, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.admin_order_stats(timestamptz, timestamptz, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.admin_order_stats(timestamptz, timestamptz, timestamptz) TO service_role;

COMMENT ON FUNCTION public.admin_order_stats(timestamptz, timestamptz, timestamptz) IS
  'Aggregates order counts/values for admin dashboard; execute only as service_role. No PII returned.';

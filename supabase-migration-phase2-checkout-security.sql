-- =============================================================================
-- Faza 2 checkout security — kompletan SQL za Supabase SQL Editor
-- Primijeni JEDNOM prije deploya app koda. Ne pokretati na produkciji bez odobrenja.
-- Izvor: supabase/migrations/20260328120000_rate_limits.sql
-- =============================================================================
-- Numeracija: generate_order_number() → short; DB = 'ORD-' || short
-- mark_checkout_email_sent: AND kad su oba identifikatora; max 1 red; kanal validiran
-- create_order_idempotent replay: status iz public.orders (ne hardkodirani pending)
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- Rate limit bucketi
-- ---------------------------------------------------------------------------
create table if not exists public.rate_limit_buckets (
  bucket_key text primary key,
  count integer not null default 0,
  window_start timestamptz not null,
  updated_at timestamptz not null default now()
);

create index if not exists rate_limit_buckets_updated_at_idx
  on public.rate_limit_buckets (updated_at);

alter table public.rate_limit_buckets enable row level security;

-- ---------------------------------------------------------------------------
-- Checkout idempotency (bez PII / access tokena u response_body)
-- status: pending | completed
-- ---------------------------------------------------------------------------
create table if not exists public.checkout_idempotency (
  idempotency_key text primary key,
  request_hash text not null,
  status text not null check (status in ('pending', 'completed')),
  order_id uuid,
  order_number text,
  subtotal numeric(12, 2),
  shipping_cost numeric(12, 2),
  total numeric(12, 2),
  customer_email_sent boolean not null default false,
  admin_email_sent boolean not null default false,
  email_sent boolean not null default false,
  response_body jsonb not null default '{}'::jsonb,
  pending_expires_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Nadogradnja ako je starija verzija tablice već lokalno kreirana
alter table public.checkout_idempotency
  add column if not exists customer_email_sent boolean not null default false;
alter table public.checkout_idempotency
  add column if not exists admin_email_sent boolean not null default false;

create index if not exists checkout_idempotency_expires_at_idx
  on public.checkout_idempotency (expires_at);

create index if not exists checkout_idempotency_pending_expires_at_idx
  on public.checkout_idempotency (pending_expires_at)
  where status = 'pending';

create index if not exists checkout_idempotency_order_number_idx
  on public.checkout_idempotency (order_number);

alter table public.checkout_idempotency enable row level security;

revoke all on table public.rate_limit_buckets from public, anon, authenticated;
revoke all on table public.checkout_idempotency from public, anon, authenticated;
grant select, insert, update, delete on table public.rate_limit_buckets to service_role;
grant select, insert, update, delete on table public.checkout_idempotency to service_role;

-- ---------------------------------------------------------------------------
-- Atomsko kreiranje narudžbe + idempotency
-- SECURITY INVOKER: poziva se isključivo kao service_role (PostgREST),
-- pa DEFINER nije potreban. search_path fiksan; objekti kvalificirani.
-- ---------------------------------------------------------------------------
create or replace function public.create_order_idempotent(
  p_idempotency_key text,
  p_request_hash text,
  p_order jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_row public.checkout_idempotency%rowtype;
  v_short text;
  v_order_number text;
  v_order_id uuid;
  v_subtotal numeric(12, 2);
  v_shipping numeric(12, 2);
  v_total numeric(12, 2);
  v_status text;
  v_now timestamptz := clock_timestamp();
  v_ttl interval := interval '7 days';
  v_lock_a int;
  v_lock_b int;
  v_result jsonb;
begin
  if p_idempotency_key is null or length(trim(p_idempotency_key)) < 8 then
    raise exception 'INVALID_IDEMPOTENCY_KEY' using errcode = 'P0001';
  end if;
  if p_request_hash is null or length(p_request_hash) < 16 then
    raise exception 'INVALID_REQUEST_HASH' using errcode = 'P0001';
  end if;
  if p_order is null then
    raise exception 'INVALID_ORDER' using errcode = 'P0001';
  end if;

  v_lock_a := ('x' || substr(md5(p_idempotency_key), 1, 8))::bit(32)::int;
  v_lock_b := ('x' || substr(md5(p_idempotency_key), 9, 8))::bit(32)::int;
  perform pg_advisory_xact_lock(v_lock_a, v_lock_b);

  select * into v_row
  from public.checkout_idempotency
  where public.checkout_idempotency.idempotency_key = p_idempotency_key
  for update;

  if found and v_row.status = 'completed' then
    if v_row.request_hash is distinct from p_request_hash then
      raise exception 'IDEMPOTENCY_KEY_REUSED_DIFFERENT_PAYLOAD' using errcode = 'P0001';
    end if;

    -- Stvarni status iz orders (ne hardkodirati 'pending' na replay)
    select coalesce(o.status, 'pending') into v_status
    from public.orders o
    where o.id = v_row.order_id;

    if not found then
      v_status := 'pending';
    end if;

    return jsonb_build_object(
      'replayed', true,
      'email_sent', coalesce(v_row.email_sent, false),
      'customer_email_sent', coalesce(v_row.customer_email_sent, false),
      'admin_email_sent', coalesce(v_row.admin_email_sent, false),
      'id', v_row.order_id,
      'order_number', v_row.order_number,
      'subtotal', v_row.subtotal,
      'shipping_cost', v_row.shipping_cost,
      'total', v_row.total,
      'status', v_status
    );
  end if;

  if found and v_row.status = 'pending' and v_row.request_hash is distinct from p_request_hash then
    raise exception 'IDEMPOTENCY_KEY_REUSED_DIFFERENT_PAYLOAD' using errcode = 'P0001';
  end if;

  if found and v_row.status = 'pending' and v_row.order_id is not null then
    select coalesce(o.status, 'pending') into v_status
    from public.orders o
    where o.id = v_row.order_id;

    if not found then
      v_status := 'pending';
    end if;

    update public.checkout_idempotency
    set
      status = 'completed',
      response_body = jsonb_build_object(
        'replayed', true,
        'email_sent', coalesce(public.checkout_idempotency.email_sent, false),
        'customer_email_sent', coalesce(public.checkout_idempotency.customer_email_sent, false),
        'admin_email_sent', coalesce(public.checkout_idempotency.admin_email_sent, false),
        'id', public.checkout_idempotency.order_id,
        'order_number', public.checkout_idempotency.order_number,
        'subtotal', public.checkout_idempotency.subtotal,
        'shipping_cost', public.checkout_idempotency.shipping_cost,
        'total', public.checkout_idempotency.total,
        'status', v_status
      ),
      pending_expires_at = null,
      updated_at = v_now
    where public.checkout_idempotency.idempotency_key = p_idempotency_key
    returning * into v_row;

    return jsonb_build_object(
      'replayed', true,
      'email_sent', coalesce(v_row.email_sent, false),
      'customer_email_sent', coalesce(v_row.customer_email_sent, false),
      'admin_email_sent', coalesce(v_row.admin_email_sent, false),
      'id', v_row.order_id,
      'order_number', v_row.order_number,
      'subtotal', v_row.subtotal,
      'shipping_cost', v_row.shipping_cost,
      'total', v_row.total,
      'status', v_status
    );
  end if;

  if not found then
    insert into public.checkout_idempotency (
      idempotency_key,
      request_hash,
      status,
      response_body,
      pending_expires_at,
      expires_at,
      created_at,
      updated_at
    )
    values (
      p_idempotency_key,
      p_request_hash,
      'pending',
      '{}'::jsonb,
      v_now + interval '2 minutes',
      v_now + v_ttl,
      v_now,
      v_now
    );
  else
    update public.checkout_idempotency
    set
      request_hash = p_request_hash,
      status = 'pending',
      pending_expires_at = v_now + interval '2 minutes',
      expires_at = v_now + v_ttl,
      updated_at = v_now
    where public.checkout_idempotency.idempotency_key = p_idempotency_key;
  end if;

  -- Ista poslovna numeracija kao postojeći TS: short = generate_order_number(), DB = ORD-||short
  v_short := public.generate_order_number();
  v_order_number := 'ORD-' || v_short;

  v_subtotal := round((p_order->>'subtotal')::numeric, 2);
  v_shipping := round((p_order->>'shipping_cost')::numeric, 2);
  v_total := round((p_order->>'total')::numeric, 2);
  v_status := coalesce(nullif(p_order->>'status', ''), 'pending');

  insert into public.orders (
    order_number,
    customer_name,
    customer_email,
    customer_phone,
    customer_address,
    customer_city,
    customer_postal_code,
    items,
    subtotal,
    shipping_cost,
    total,
    status,
    notes
  )
  values (
    v_order_number,
    p_order->>'customer_name',
    p_order->>'customer_email',
    p_order->>'customer_phone',
    p_order->>'customer_address',
    p_order->>'customer_city',
    p_order->>'customer_postal_code',
    coalesce(p_order->'items', '[]'::jsonb),
    v_subtotal,
    v_shipping,
    v_total,
    v_status,
    p_order->>'notes'
  )
  returning id into v_order_id;

  v_result := jsonb_build_object(
    'replayed', false,
    'email_sent', false,
    'customer_email_sent', false,
    'admin_email_sent', false,
    'id', v_order_id,
    'order_number', v_order_number,
    'subtotal', v_subtotal,
    'shipping_cost', v_shipping,
    'total', v_total,
    'status', v_status
  );

  update public.checkout_idempotency
  set
    status = 'completed',
    order_id = v_order_id,
    order_number = v_order_number,
    subtotal = v_subtotal,
    shipping_cost = v_shipping,
    total = v_total,
    customer_email_sent = false,
    admin_email_sent = false,
    email_sent = false,
    response_body = v_result,
    pending_expires_at = null,
    updated_at = clock_timestamp(),
    expires_at = clock_timestamp() + v_ttl
  where public.checkout_idempotency.idempotency_key = p_idempotency_key;

  return v_result;
end;
$$;

revoke all on function public.create_order_idempotent(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.create_order_idempotent(text, text, jsonb) to service_role;

-- Ukloni eventualni stari 2-arg overload (izbjegni PostgREST ambiguoust)
drop function if exists public.mark_checkout_email_sent(text, text);

-- p_channel: 'customer' | 'admin' | 'both'
-- Identifikatori: oba → AND (ista narudžba); samo jedan → taj; nijedan → updated:false.
-- Mismatch / 0 ili >1 redova → ne mijenjaj ništa, updated:false.
create or replace function public.mark_checkout_email_sent(
  p_idempotency_key text default null,
  p_order_number text default null,
  p_channel text default 'both'
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_row public.checkout_idempotency%rowtype;
  v_key text := nullif(trim(coalesce(p_idempotency_key, '')), '');
  v_order_number text := nullif(trim(coalesce(p_order_number, '')), '');
  v_channel text := lower(trim(coalesce(p_channel, '')));
  v_match_count int := 0;
begin
  if v_channel not in ('customer', 'admin', 'both') then
    return jsonb_build_object('updated', false, 'error', 'invalid_channel');
  end if;

  if v_key is null and v_order_number is null then
    return jsonb_build_object('updated', false, 'error', 'missing_identifier');
  end if;

  if v_key is not null and v_order_number is not null then
    select count(*)::int into v_match_count
    from public.checkout_idempotency
    where public.checkout_idempotency.status = 'completed'
      and public.checkout_idempotency.idempotency_key = v_key
      and public.checkout_idempotency.order_number = v_order_number;

    if v_match_count <> 1 then
      return jsonb_build_object('updated', false);
    end if;

    select * into v_row
    from public.checkout_idempotency
    where public.checkout_idempotency.status = 'completed'
      and public.checkout_idempotency.idempotency_key = v_key
      and public.checkout_idempotency.order_number = v_order_number
    for update;
  elsif v_key is not null then
    select count(*)::int into v_match_count
    from public.checkout_idempotency
    where public.checkout_idempotency.status = 'completed'
      and public.checkout_idempotency.idempotency_key = v_key;

    if v_match_count <> 1 then
      return jsonb_build_object('updated', false);
    end if;

    select * into v_row
    from public.checkout_idempotency
    where public.checkout_idempotency.status = 'completed'
      and public.checkout_idempotency.idempotency_key = v_key
    for update;
  else
    select count(*)::int into v_match_count
    from public.checkout_idempotency
    where public.checkout_idempotency.status = 'completed'
      and public.checkout_idempotency.order_number = v_order_number;

    if v_match_count <> 1 then
      return jsonb_build_object('updated', false);
    end if;

    select * into v_row
    from public.checkout_idempotency
    where public.checkout_idempotency.status = 'completed'
      and public.checkout_idempotency.order_number = v_order_number
    for update;
  end if;

  if not found then
    return jsonb_build_object('updated', false);
  end if;

  -- Ažuriraj isključivo po PK (najviše jedan red)
  update public.checkout_idempotency
  set
    customer_email_sent = case
      when v_channel in ('customer', 'both') then true
      else public.checkout_idempotency.customer_email_sent
    end,
    admin_email_sent = case
      when v_channel in ('admin', 'both') then true
      else public.checkout_idempotency.admin_email_sent
    end,
    updated_at = clock_timestamp()
  where public.checkout_idempotency.idempotency_key = v_row.idempotency_key;

  update public.checkout_idempotency
  set email_sent = (customer_email_sent and admin_email_sent),
      updated_at = clock_timestamp()
  where public.checkout_idempotency.idempotency_key = v_row.idempotency_key
  returning * into v_row;

  return jsonb_build_object(
    'updated', true,
    'customer_email_sent', v_row.customer_email_sent,
    'admin_email_sent', v_row.admin_email_sent,
    'email_sent', v_row.email_sent
  );
end;
$$;

revoke all on function public.mark_checkout_email_sent(text, text, text) from public, anon, authenticated;
grant execute on function public.mark_checkout_email_sent(text, text, text) to service_role;

create or replace function public.cleanup_security_ephemera()
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_rate int := 0;
  v_idem int := 0;
begin
  delete from public.rate_limit_buckets
  where public.rate_limit_buckets.updated_at < clock_timestamp() - interval '48 hours';
  get diagnostics v_rate = row_count;

  delete from public.checkout_idempotency
  where public.checkout_idempotency.expires_at < clock_timestamp()
     or (
       public.checkout_idempotency.status = 'pending'
       and coalesce(public.checkout_idempotency.pending_expires_at, public.checkout_idempotency.updated_at)
           < clock_timestamp() - interval '1 hour'
     );
  get diagnostics v_idem = row_count;

  return jsonb_build_object(
    'rate_limit_deleted', v_rate,
    'idempotency_deleted', v_idem,
    'orders_deleted', 0
  );
end;
$$;

revoke all on function public.cleanup_security_ephemera() from public, anon, authenticated;
grant execute on function public.cleanup_security_ephemera() to service_role;

-- Opcionalni pg_cron (zakomentirano — ne aktivirati bez odobrenja)
-- select cron.schedule(
--   'cleanup-security-ephemera',
--   '15 * * * *',
--   $$select public.cleanup_security_ephemera()$$
-- );

COMMIT;

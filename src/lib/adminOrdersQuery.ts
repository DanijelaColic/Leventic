import type { SupabaseClient } from '@supabase/supabase-js'
// Shared by API routes only — UI imports types alone to avoid bundling DB helpers.

export const ORDERS_PAGE_SIZE = 50
/** Max rows per PostgREST request (default project limit). Do not raise globally. */
export const SUPABASE_PAGE_CAP = 1000

export type OrderListSortField =
  | 'created_at'
  | 'total'
  | 'status'
  | 'order_number'

export type OrderListParams = {
  page: number
  pageSize: number
  status?: string
  q?: string
  sortField?: OrderListSortField
  sortDir?: 'asc' | 'desc'
}

const ORDER_STATUSES = new Set([
  'pending',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
])

/** Escape % and _ for PostgREST ilike patterns. */
export function escapeIlike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
}

export function parseOrderListParams(url: URL): OrderListParams {
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') || '1', 10) || 1)
  const rawSize = Number.parseInt(
    url.searchParams.get('pageSize') || String(ORDERS_PAGE_SIZE),
    10,
  )
  const pageSize = Math.min(
    SUPABASE_PAGE_CAP,
    Math.max(1, Number.isFinite(rawSize) ? rawSize : ORDERS_PAGE_SIZE),
  )

  const statusRaw = url.searchParams.get('status') || ''
  const status =
    statusRaw && statusRaw !== 'all' && ORDER_STATUSES.has(statusRaw)
      ? statusRaw
      : undefined

  const q = (url.searchParams.get('q') || '').trim().slice(0, 200) || undefined

  const sortParam = url.searchParams.get('sort') || 'created_at'
  const sortField: OrderListSortField =
    sortParam === 'total' ||
    sortParam === 'status' ||
    sortParam === 'order_number' ||
    sortParam === 'date'
      ? sortParam === 'date'
        ? 'created_at'
        : sortParam
      : 'created_at'

  const sortDir =
    url.searchParams.get('dir') === 'asc' ? 'asc' : ('desc' as const)

  return { page, pageSize, status, q, sortField, sortDir }
}

type Filterable = {
  eq: (column: string, value: string) => Filterable
  or: (filters: string) => Filterable
}

/** Apply status + text search to a Supabase query builder. */
export function applyOrderFilters<T extends Filterable>(
  query: T,
  params: Pick<OrderListParams, 'status' | 'q'>,
): T {
  let next = query
  if (params.status) {
    next = next.eq('status', params.status) as T
  }
  if (params.q) {
    // Quoted patterns so commas in search do not break PostgREST or()
    const pattern = `"%${escapeIlike(params.q).replace(/"/g, '')}%"`
    next = next.or(
      [
        `order_number.ilike.${pattern}`,
        `customer_name.ilike.${pattern}`,
        `customer_email.ilike.${pattern}`,
        `customer_phone.ilike.${pattern}`,
        `customer_city.ilike.${pattern}`,
      ].join(','),
    ) as T
  }
  return next
}

/**
 * Stable list order: primary sort + id DESC as tie-breaker
 * (UUID lexicographic is stable enough with created_at).
 */
export function applyOrderSort<
  T extends {
    order: (
      column: string,
      options?: { ascending?: boolean; nullsFirst?: boolean },
    ) => T
  },
>(
  query: T,
  sortField: OrderListSortField = 'created_at',
  sortDir: 'asc' | 'desc' = 'desc',
): T {
  const ascending = sortDir === 'asc'
  let next = query.order(sortField, { ascending })
  // Secondary key always desc id so paging does not shuffle ties
  next = next.order('id', { ascending: false })
  return next
}

export type ZagrebYmd = { y: number; m: number; d: number }

/** Kalendarski Y-M-D u Europe/Zagreb za dani trenutak. */
export function zagrebYmd(reference = new Date()): ZagrebYmd {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Zagreb',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(reference)

  return {
    y: Number(parts.find((p) => p.type === 'year')?.value ?? '1970'),
    m: Number(parts.find((p) => p.type === 'month')?.value ?? '01'),
    d: Number(parts.find((p) => p.type === 'day')?.value ?? '01'),
  }
}

/** Pomak kalendarskog datuma (UTC civil date arithmetic). */
export function addCalendarDays(ymd: ZagrebYmd, deltaDays: number): ZagrebYmd {
  const dt = new Date(Date.UTC(ymd.y, ymd.m - 1, ymd.d + deltaDays))
  return {
    y: dt.getUTCFullYear(),
    m: dt.getUTCMonth() + 1,
    d: dt.getUTCDate(),
  }
}

/**
 * Lokalna ponoć Europe/Zagreb za Y-M-D → UTC ISO.
 * Koristi shortOffset za taj dan (CET/CEST).
 */
export function zagrebLocalMidnightIso(ymd: ZagrebYmd): string {
  const { y, m, d } = ymd
  const probe = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  const offsetParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Zagreb',
    timeZoneName: 'shortOffset',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(probe)

  const tzName =
    offsetParts.find((p) => p.type === 'timeZoneName')?.value || 'GMT+0'
  const match = tzName.match(/GMT([+-]\d{1,2})(?::?(\d{2}))?/)
  const hours = match ? Number(match[1]) : 0
  const mins = match && match[2] ? Number(match[2]) : 0
  const offsetMs = (hours * 60 + Math.sign(hours) * mins) * 60 * 1000

  return new Date(Date.UTC(y, m - 1, d) - offsetMs).toISOString()
}

/** 0 = ponedjeljak … 6 = nedjelja, za kalendarski dan u Zagrebu. */
export function zagrebMondayBasedWeekday(ymd: ZagrebYmd): number {
  const noon = new Date(zagrebLocalMidnightIso(ymd))
  noon.setUTCHours(noon.getUTCHours() + 12)
  const wd = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Zagreb',
    weekday: 'short',
  }).format(noon)
  const map: Record<string, number> = {
    Mon: 0,
    Tue: 1,
    Wed: 2,
    Thu: 3,
    Fri: 4,
    Sat: 5,
    Sun: 6,
  }
  return map[wd] ?? 0
}

/** Početak današnjeg dana 00:00 Europe/Zagreb. */
export function zagrebDayStartIso(reference = new Date()): string {
  return zagrebLocalMidnightIso(zagrebYmd(reference))
}

/**
 * Kalendarski prozori Europe/Zagreb:
 * - danas: od 00:00 danas
 * - tjedan: od ponedjeljka 00:00 (ISO tjedan)
 * - mjesec: od 1. u mjesecu 00:00
 */
export function orderStatWindows(reference = new Date()) {
  const today = zagrebYmd(reference)
  const monday = addCalendarDays(today, -zagrebMondayBasedWeekday(today))
  const monthFirst = { y: today.y, m: today.m, d: 1 }

  return {
    todayStart: zagrebLocalMidnightIso(today),
    weekStart: zagrebLocalMidnightIso(monday),
    monthStart: zagrebLocalMidnightIso(monthFirst),
  }
}

export type OrderStats = {
  total: number
  today: number
  thisWeek: number
  thisMonth: number
  totalValue: number
  todayValue: number
  weekValue: number
  monthValue: number
  statusCounts: Record<string, number>
}

type ThinOrderRow = {
  total: number | string | null
  status: string | null
  created_at: string
}

function toNumber(value: number | string | null | undefined): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : 0
}

/** Aggregate thin rows (no PII) — used as RPC fallback. */
export function aggregateThinOrders(
  rows: ThinOrderRow[],
  reference = new Date(),
): OrderStats {
  const { todayStart, weekStart, monthStart } = orderStatWindows(reference)
  const todayMs = Date.parse(todayStart)
  const weekMs = Date.parse(weekStart)
  const monthMs = Date.parse(monthStart)

  const statusCounts: Record<string, number> = {
    pending: 0,
    processing: 0,
    shipped: 0,
    delivered: 0,
    cancelled: 0,
  }

  let totalValue = 0
  let today = 0
  let thisWeek = 0
  let thisMonth = 0
  let todayValue = 0
  let weekValue = 0
  let monthValue = 0

  for (const row of rows) {
    const total = toNumber(row.total)
    const created = Date.parse(row.created_at)
    totalValue += total

    const status = row.status || 'pending'
    statusCounts[status] = (statusCounts[status] || 0) + 1

    if (created >= todayMs) {
      today += 1
      todayValue += total
    }
    if (created >= weekMs) {
      thisWeek += 1
      weekValue += total
    }
    if (created >= monthMs) {
      thisMonth += 1
      monthValue += total
    }
  }

  return {
    total: rows.length,
    today,
    thisWeek,
    thisMonth,
    totalValue,
    todayValue,
    weekValue,
    monthValue,
    statusCounts,
  }
}

/**
 * Fetch only total/status/created_at in pages of SUPABASE_PAGE_CAP.
 * No customer PII. Used when RPC is unavailable.
 */
export async function fetchThinOrdersForStats(
  client: SupabaseClient,
): Promise<ThinOrderRow[]> {
  const rows: ThinOrderRow[] = []
  let from = 0

  for (;;) {
    const to = from + SUPABASE_PAGE_CAP - 1
    const { data, error } = await client
      .from('orders')
      .select('total,status,created_at')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to)

    if (error) throw error
    const batch = (data || []) as ThinOrderRow[]
    rows.push(...batch)
    if (batch.length < SUPABASE_PAGE_CAP) break
    from += SUPABASE_PAGE_CAP
  }

  return rows
}

export async function fetchOrderStats(
  client: SupabaseClient,
  reference = new Date(),
): Promise<OrderStats> {
  const windows = orderStatWindows(reference)

  const { data, error } = await client.rpc('admin_order_stats', {
    p_today_start: windows.todayStart,
    p_week_start: windows.weekStart,
    p_month_start: windows.monthStart,
  })

  if (!error && data) {
    const raw = data as OrderStats
    return {
      total: Number(raw.total) || 0,
      today: Number(raw.today) || 0,
      thisWeek: Number(raw.thisWeek) || 0,
      thisMonth: Number(raw.thisMonth) || 0,
      totalValue: toNumber(raw.totalValue),
      todayValue: toNumber(raw.todayValue),
      weekValue: toNumber(raw.weekValue),
      monthValue: toNumber(raw.monthValue),
      statusCounts: {
        pending: Number(raw.statusCounts?.pending) || 0,
        processing: Number(raw.statusCounts?.processing) || 0,
        shipped: Number(raw.statusCounts?.shipped) || 0,
        delivered: Number(raw.statusCounts?.delivered) || 0,
        cancelled: Number(raw.statusCounts?.cancelled) || 0,
      },
    }
  }

  console.warn(
    '[adminOrders] admin_order_stats RPC unavailable, using thin-column fallback:',
    error?.message,
  )
  const thin = await fetchThinOrdersForStats(client)
  return aggregateThinOrders(thin, reference)
}

export type ListedOrder = Record<string, unknown> & {
  id: string
  created_at: string
}

export async function fetchOrdersPage(
  client: SupabaseClient,
  params: OrderListParams,
): Promise<{ orders: ListedOrder[]; total: number }> {
  const from = (params.page - 1) * params.pageSize
  const to = from + params.pageSize - 1

  let query = client
    .from('orders')
    .select('*', { count: 'exact' })

  query = applyOrderFilters(query as never, params) as typeof query
  query = applyOrderSort(
    query as never,
    params.sortField,
    params.sortDir,
  ) as typeof query

  const { data, error, count } = await query.range(from, to)
  if (error) throw error

  return {
    orders: (data || []) as ListedOrder[],
    total: count ?? 0,
  }
}

/** Batched export — pages of SUPABASE_PAGE_CAP, stable sort, dedupe by id. */
export async function* iterateFilteredOrders(
  client: SupabaseClient,
  params: Pick<OrderListParams, 'status' | 'q' | 'sortField' | 'sortDir'>,
  columns = '*',
): AsyncGenerator<ListedOrder[], void, unknown> {
  const seen = new Set<string>()
  let from = 0

  for (;;) {
    const to = from + SUPABASE_PAGE_CAP - 1
    let query = client.from('orders').select(columns)
    query = applyOrderFilters(query as never, params) as typeof query
    query = applyOrderSort(
      query as never,
      params.sortField || 'created_at',
      params.sortDir || 'desc',
    ) as typeof query

    const { data, error } = await query.range(from, to)
    if (error) throw error

    const batch = (data || []) as ListedOrder[]
    const unique = batch.filter((row) => {
      const id = String(row.id)
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })

    if (unique.length) yield unique
    if (batch.length < SUPABASE_PAGE_CAP) break
    from += SUPABASE_PAGE_CAP
  }
}

/** CSV ćelija + zaštita od formula injection (=, +, -, @, tab, CR). */
export function csvEscape(value: unknown): string {
  const raw = String(value ?? '')
  const escaped = raw.replace(/"/g, '""')
  if (/^[=+\-@\t\r]/.test(escaped)) {
    return `"'${escaped}"`
  }
  return `"${escaped}"`
}

/**
 * Sintetički test paginacije, kalendarske statistike (Zagreb) i CSV batch dedupe.
 * Ne dira produkcijsku bazu.
 */
import assert from 'node:assert/strict'
import {
  ORDERS_PAGE_SIZE,
  SUPABASE_PAGE_CAP,
  addCalendarDays,
  aggregateThinOrders,
  escapeIlike,
  orderStatWindows,
  parseOrderListParams,
  zagrebDayStartIso,
  zagrebLocalMidnightIso,
  zagrebMondayBasedWeekday,
  zagrebYmd,
} from '../src/lib/adminOrdersQuery.ts'

function makeSyntheticOrders(count) {
  const rows = []
  const base = Date.parse('2026-12-12T10:00:00+01:00')
  for (let i = 0; i < count; i++) {
    const created = new Date(base - i * 60 * 60 * 1000).toISOString()
    rows.push({
      id: `id-${String(i).padStart(5, '0')}`,
      total: 10 + (i % 7),
      status: ['pending', 'processing', 'shipped', 'delivered', 'cancelled'][i % 5],
      created_at: created,
    })
  }
  return rows
}

function fetchPage(allSorted, page, pageSize) {
  const start = (page - 1) * pageSize
  return allSorted.slice(start, start + pageSize)
}

function exportAllBatched(allSorted, cap = SUPABASE_PAGE_CAP) {
  const seen = new Set()
  const out = []
  for (let from = 0; ; from += cap) {
    const batch = allSorted.slice(from, from + cap)
    for (const row of batch) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      out.push(row)
    }
    if (batch.length < cap) break
  }
  return out
}

const TOTAL = 1113

const synthetic = makeSyntheticOrders(TOTAL)
const sorted = [...synthetic].sort((a, b) => {
  const t = Date.parse(b.created_at) - Date.parse(a.created_at)
  return t !== 0 ? t : b.id.localeCompare(a.id)
})

// --- Paginacija ---
const totalPages = Math.ceil(TOTAL / ORDERS_PAGE_SIZE)
assert.equal(ORDERS_PAGE_SIZE, 50)
assert.equal(totalPages, 23)
const page1 = fetchPage(sorted, 1, ORDERS_PAGE_SIZE)
const page23 = fetchPage(sorted, 23, ORDERS_PAGE_SIZE)
assert.equal(page1.length, 50)
assert.equal(page23.length, TOTAL - 50 * 22)

const capped = sorted.slice(0, SUPABASE_PAGE_CAP)
assert.equal(capped.length, 1000)

const stats = aggregateThinOrders(sorted, new Date('2026-12-12T15:00:00+01:00'))
assert.equal(stats.total, TOTAL)

const exported = exportAllBatched(sorted)
assert.equal(exported.length, TOTAL)

const params = parseOrderListParams(
  new URL('https://x.test/api/admin/orders?page=2&status=pending&q=ana&sort=total&dir=asc'),
)
assert.equal(params.page, 2)
assert.equal(params.pageSize, 50)
assert.equal(escapeIlike('100%_off'), '100\\%\\_off')

// --- Kalendarski prozori Europe/Zagreb ---
// Subota 12.12.2026 → tjedan od ponedjeljka 7.12.2026, mjesec od 1.12.2026
const sat = new Date('2026-12-12T15:00:00+01:00')
const satWin = orderStatWindows(sat)
assert.equal(zagrebMondayBasedWeekday(zagrebYmd(sat)), 5) // Saturday
assert.equal(satWin.todayStart, zagrebLocalMidnightIso({ y: 2026, m: 12, d: 12 }))
assert.equal(satWin.weekStart, zagrebLocalMidnightIso({ y: 2026, m: 12, d: 7 }))
assert.equal(satWin.monthStart, zagrebLocalMidnightIso({ y: 2026, m: 12, d: 1 }))
assert.equal(satWin.todayStart, zagrebDayStartIso(sat))

// Prijelaz tjedna: nedjelja → ponedjeljak
const sunday = new Date('2026-12-13T23:30:00+01:00') // nedjelja
const monday = new Date('2026-12-14T00:30:00+01:00') // ponedjeljak
const sunWin = orderStatWindows(sunday)
const monWin = orderStatWindows(monday)
assert.equal(sunWin.weekStart, zagrebLocalMidnightIso({ y: 2026, m: 12, d: 7 }))
assert.equal(monWin.weekStart, zagrebLocalMidnightIso({ y: 2026, m: 12, d: 14 }))
assert.notEqual(sunWin.weekStart, monWin.weekStart)

// Prijelaz mjeseca: 31.12 → 1.1.
const nye = new Date('2026-12-31T22:00:00+01:00')
const ny = new Date('2027-01-01T01:00:00+01:00')
const nyeWin = orderStatWindows(nye)
const nyWin = orderStatWindows(ny)
assert.equal(nyeWin.monthStart, zagrebLocalMidnightIso({ y: 2026, m: 12, d: 1 }))
assert.equal(nyWin.monthStart, zagrebLocalMidnightIso({ y: 2027, m: 1, d: 1 }))
assert.notEqual(nyeWin.monthStart, nyWin.monthStart)

// Agregacija na granici mjeseca: narudžba 30.11. nije u "ovaj mjesec" 12.12.
const boundaryRows = [
  { total: 100, status: 'pending', created_at: '2026-11-30T23:00:00+01:00' },
  { total: 50, status: 'pending', created_at: '2026-12-01T00:00:00+01:00' },
  { total: 25, status: 'pending', created_at: '2026-12-07T00:00:00+01:00' },
  { total: 10, status: 'pending', created_at: '2026-12-12T10:00:00+01:00' },
]
const boundaryStats = aggregateThinOrders(boundaryRows, sat)
assert.equal(boundaryStats.thisMonth, 3) // 1., 7., 12. XII — ne 30. XI
assert.equal(boundaryStats.monthValue, 85)
assert.equal(boundaryStats.thisWeek, 2) // od pon 7.12. → 7. i 12.
assert.equal(boundaryStats.weekValue, 35)
assert.equal(boundaryStats.today, 1)
assert.equal(boundaryStats.todayValue, 10)

assert.deepEqual(addCalendarDays({ y: 2026, m: 12, d: 1 }, -1), {
  y: 2026,
  m: 11,
  d: 30,
})

console.log(
  JSON.stringify(
    {
      ok: true,
      TOTAL,
      totalPages,
      calendar: {
        sat: satWin,
        weekFlip: { sunday: sunWin.weekStart, monday: monWin.weekStart },
        monthFlip: { dec: nyeWin.monthStart, jan: nyWin.monthStart },
        boundaryStats: {
          thisMonth: boundaryStats.thisMonth,
          thisWeek: boundaryStats.thisWeek,
          today: boundaryStats.today,
        },
      },
    },
    null,
    2,
  ),
)

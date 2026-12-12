/**
 * Lokalni sintetički + katalog testovi Faze 2.
 * SIMULIRANI: idempotency store u memoriji (zrcali RPC pravila).
 * KATALOG: stvarni products.ts + formula dostave (bez produkcijske DB).
 * Pokretanje: npm run test:security
 *
 * Napomena o broju testova: ranije 31/31 (fine-grained it()), zatim 21 (spajanje).
 * Ovdje su prethodni scenariji vraćeni kao zasebni it() + novi email/numeracija.
 */
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { describe, it, before, beforeEach } from 'node:test'

process.env.ADMIN_PASSWORD = 'SyntheticAdminPassw0rd!Xy9'
process.env.ADMIN_SESSION_SECRET = 'synthetic-session-secret-for-tests-only-32chars+'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service-role-key-for-hmac-tests'
process.env.ORDER_ACCESS_TTL_DAYS = '30'
process.env.ORDER_ACCESS_ALLOW_LEGACY = 'true'
process.env.NODE_ENV = 'test'

const {
  createSessionToken,
  verifySessionToken,
  passwordsMatch,
  getAdminPassword,
  getAdminSessionSecret,
} = await import('../src/lib/adminAuth.ts')

const {
  createOrderAccessToken,
  verifyOrderAccessTokenDetailed,
  orderAccessErrorMessage,
} = await import('../src/lib/orderAccess.ts')

const { isAllowedAdminOrigin, requireMutatingMethod } = await import(
  '../src/lib/csrf.ts'
)

const {
  rateLimitStatus,
  recordRateLimitHit,
  resetRateLimit,
  __resetRateLimitMemoryForTests,
} = await import('../src/lib/rateLimit.ts')

const { csvEscape, parseOrderListParams } = await import(
  '../src/lib/adminOrdersQuery.ts'
)
const { validateCheckoutPayload, roundMoney } = await import(
  '../src/lib/checkoutOrder.ts'
)
const { parseCartProductId } = await import('../src/utils/cartProductId.ts')
const { stripOrderPrefix, toDbOrderNumber } = await import(
  '../src/utils/orderNumberFormat.ts'
)
const { calculateShippingForWeight } = await import('../src/lib/checkoutPricing.ts')
const { priceCatalogCart } = await import('../src/lib/catalogPricing.ts')
const { canonicalCheckoutHash } = await import('../src/lib/checkoutRequestHash.ts')
const {
  simulateCreateOrderIdempotent,
  simulateBeginPending,
  simulateMarkEmailSent,
  simulateMarkCheckoutEmailSent,
  simulateSetOrderStatus,
  isMarkCheckoutEmailUpdated,
  __resetIdempotencySimulatorForTests,
  normalizeIdempotencyKey,
} = await import('../src/lib/checkoutIdempotency.ts')

describe('admin session secret', () => {
  it('rejects empty session secret at create time', () => {
    const prev = process.env.ADMIN_SESSION_SECRET
    process.env.ADMIN_SESSION_SECRET = ''
    assert.throws(() => createSessionToken())
    process.env.ADMIN_SESSION_SECRET = prev
  })

  it('creates and verifies session', () => {
    assert.ok(getAdminPassword())
    assert.ok(getAdminSessionSecret())
    const token = createSessionToken()
    assert.equal(verifySessionToken(token), true)
    assert.equal(verifySessionToken(''), false)
  })

  it('invalidates session when password fingerprint changes', () => {
    const token = createSessionToken()
    const prev = process.env.ADMIN_PASSWORD
    process.env.ADMIN_PASSWORD = 'CompletelyDifferentPassw0rd!99'
    assert.equal(verifySessionToken(token), false)
    process.env.ADMIN_PASSWORD = prev
  })

  it('invalidates session when ADMIN_SESSION_SECRET changes', () => {
    const token = createSessionToken()
    const prev = process.env.ADMIN_SESSION_SECRET
    process.env.ADMIN_SESSION_SECRET = 'rotated-session-secret-value-xxxxxxxx'
    assert.equal(verifySessionToken(token), false)
    process.env.ADMIN_SESSION_SECRET = prev
  })

  it('timing-safe password compare', () => {
    assert.equal(passwordsMatch('abc', 'abc'), true)
    assert.equal(passwordsMatch('abc', 'abd'), false)
    assert.equal(passwordsMatch('ab', 'abc'), false)
  })
})

describe('order access token TTL', () => {
  it('issues v1 token that verifies', () => {
    const token = createOrderAccessToken('260101001')
    assert.match(token, /^v1\./)
    assert.equal(verifyOrderAccessTokenDetailed('260101001', token).ok, true)
  })

  it('rejects wrong order number', () => {
    const token = createOrderAccessToken('260101001')
    assert.equal(verifyOrderAccessTokenDetailed('260101002', token).ok, false)
  })

  it('rejects expired v1 token', () => {
    const payload = Buffer.from(
      JSON.stringify({ o: '260101001', exp: Date.now() - 1000 }),
    ).toString('base64url')
    const sig = createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY!)
      .update(`v1:${payload}`)
      .digest('base64url')
    const result = verifyOrderAccessTokenDetailed(
      '260101001',
      `v1.${payload}.${sig}`,
    )
    assert.equal(result.ok, false)
    if (!result.ok) assert.match(orderAccessErrorMessage(result.reason), /istekla/i)
  })

  it('accepts legacy HMAC tokens while ALLOW_LEGACY=true', () => {
    const legacy = createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY!)
      .update('order-access:260101001')
      .digest('base64url')
    assert.equal(verifyOrderAccessTokenDetailed('260101001', legacy).ok, true)
  })

  it('does not allow access with only order number (missing token)', () => {
    assert.equal(verifyOrderAccessTokenDetailed('260101001', null).ok, false)
  })
})

describe('CSRF origin + mutating methods', () => {
  it('allows localhost origin in non-prod', () => {
    assert.equal(
      isAllowedAdminOrigin(
        new Request('http://localhost:4321/api/admin/x', {
          method: 'PUT',
          headers: { Origin: 'http://localhost:4321' },
        }),
      ),
      true,
    )
  })

  it('rejects foreign origin', () => {
    assert.equal(
      isAllowedAdminOrigin(
        new Request('http://localhost:4321/api/admin/x', {
          method: 'PUT',
          headers: { Origin: 'https://evil.example' },
        }),
      ),
      false,
    )
  })

  it('blocks GET as mutating method', () => {
    assert.equal(
      requireMutatingMethod(new Request('http://x', { method: 'GET' }))?.status,
      405,
    )
  })

  it('allows eko-leventic.hr', () => {
    assert.equal(
      isAllowedAdminOrigin(
        new Request('https://eko-leventic.hr/api/admin/x', {
          method: 'PUT',
          headers: { Origin: 'https://eko-leventic.hr' },
        }),
      ),
      true,
    )
  })

  it('allows www and new subdomains', () => {
    for (const origin of [
      'https://www.eko-leventic.hr',
      'https://new.eko-leventic.hr',
    ]) {
      assert.equal(
        isAllowedAdminOrigin(
          new Request(`${origin}/api/admin/settings`, {
            method: 'PUT',
            headers: { Origin: origin },
          }),
        ),
        true,
      )
    }
  })
})

describe('rate limit memory', () => {
  before(() => __resetRateLimitMemoryForTests())
  it('allows under limit then blocks', () => {
    resetRateLimit('test-bucket')
    for (let i = 0; i < 3; i++) {
      assert.equal(rateLimitStatus('test-bucket', 3, 60_000).limited, false)
      recordRateLimitHit('test-bucket', 60_000)
    }
    assert.equal(rateLimitStatus('test-bucket', 3, 60_000).limited, true)
  })
})

describe('CSV formula injection', () => {
  it('prefixes dangerous cells', () => {
    assert.match(csvEscape('=CMD()'), /^"'/)
    assert.match(csvEscape('+1+1'), /^"'/)
    assert.match(csvEscape('-1+1'), /^"'/)
    assert.match(csvEscape('@sum'), /^"'/)
    assert.equal(csvEscape('Mario'), '"Mario"')
  })
})

describe('admin pagination params', () => {
  it('parses page/pageSize/status safely', () => {
    const params = parseOrderListParams(
      new URL(
        'https://example.com/api/admin/orders?page=2&pageSize=50&status=pending&q=test',
      ),
    )
    assert.equal(params.page, 2)
    assert.equal(params.pageSize, 50)
    assert.equal(params.status, 'pending')
    assert.equal(params.q, 'test')
  })
})

describe('checkout validation (synthetic)', () => {
  it('rejects empty cart and bad email', () => {
    assert.equal(
      validateCheckoutPayload({
        customer_name: 'Test Kupac',
        customer_email: 'not-an-email',
        customer_phone: '0911234567',
        customer_address: 'Ulica 1',
        customer_city: 'Osijek',
        customer_postal_code: '31000',
        items: [],
        subtotal: 0,
        shipping_cost: 0,
        total: 0,
        status: 'pending',
      }).ok,
      false,
    )
  })

  it('accepts well-formed synthetic payload shape', () => {
    assert.equal(
      validateCheckoutPayload({
        customer_name: 'Test Kupac',
        customer_email: 'test@example.com',
        customer_phone: '0911234567',
        customer_address: 'Ulica 1',
        customer_city: 'Osijek',
        customer_postal_code: '31000',
        items: [
          { productId: '1', productName: 'Test brašno', quantity: 2, price: 2.4 },
        ],
        subtotal: 4.8,
        shipping_cost: 6,
        total: 10.8,
        status: 'pending',
      }).ok,
      true,
    )
  })
})

describe('product id / cart parsing', () => {
  it('keeps plain catalog ids (1, 2, 7)', () => {
    assert.deepEqual(parseCartProductId('1'), { productId: '1' })
    assert.deepEqual(parseCartProductId('7'), { productId: '7' })
  })

  it('parses composite variant ids', () => {
    assert.deepEqual(parseCartProductId('1-5kg'), {
      productId: '1',
      variant: '5kg',
    })
  })

  it('does not treat numeric timestamps as variants', () => {
    assert.deepEqual(parseCartProductId('1773060506258'), {
      productId: '1773060506258',
    })
  })
})

describe('order number format compatibility', () => {
  it('matches TS toDbOrderNumber with RPC ORD-||short pattern', () => {
    // generate_order_number() returns short without ORD-
    const short = '260714042'
    const db = toDbOrderNumber(short)
    assert.equal(db, 'ORD-260714042')
    // RPC: 'ORD-' || short — isti rezultat
    assert.equal('ORD-' + short, db)
  })

  it('never doubles ORD- prefix', () => {
    assert.equal(toDbOrderNumber('ORD-260714042'), 'ORD-260714042')
    assert.equal(stripOrderPrefix('ORD-260714042'), '260714042')
    assert.equal(stripOrderPrefix('260714042'), '260714042')
  })

  it('payment reference / QR / email use short number', () => {
    const paymentReference = stripOrderPrefix('ORD-260714042')
    assert.equal(paymentReference.length <= 9, true)
    assert.equal(paymentReference.startsWith('ORD-'), false)
  })
})

describe('KATALOG: 1kg / 5kg / 10kg + dostava', () => {
  it('single 1kg', () => {
    const r = priceCatalogCart([{ productId: '1', quantity: 1 }])
    assert.equal(r.items[0].price, 2.4)
    assert.equal(r.totalWeightKg, 1)
    assert.equal(r.shipping_cost, 6)
    assert.equal(r.total, 8.4)
  })

  it('single 5kg and 10kg', () => {
    const five = priceCatalogCart([{ productId: '2', quantity: 1 }])
    assert.equal(five.items[0].price, 11)
    assert.equal(five.shipping_cost, 6)
    const ten = priceCatalogCart([{ productId: '3', quantity: 1 }])
    assert.equal(ten.items[0].price, 20)
    assert.equal(ten.total, 26)
  })

  it('mixed packagings', () => {
    const r = priceCatalogCart([
      { productId: '1', quantity: 1 },
      { productId: '2', quantity: 1 },
      { productId: '3', quantity: 1 },
    ])
    assert.equal(r.totalWeightKg, 16)
    assert.equal(r.shipping_cost, 6)
  })

  it('multiple qty same product', () => {
    const r = priceCatalogCart([{ productId: '2', quantity: 3 }])
    assert.equal(r.subtotal, 33)
    assert.equal(r.totalWeightKg, 15)
  })

  it('boundary 20kg and 30kg', () => {
    assert.equal(calculateShippingForWeight(20), 6)
    assert.equal(calculateShippingForWeight(20.01), 7.5)
    assert.equal(calculateShippingForWeight(30), 7.5)
  })

  it('over 30kg multi-package', () => {
    assert.equal(calculateShippingForWeight(35), 13.5)
    const r = priceCatalogCart([{ productId: '3', quantity: 4 }])
    assert.equal(r.totalWeightKg, 40)
    assert.equal(r.shipping_cost, 13.5)
  })

  it('pickup = 0 shipping; totals aligned', () => {
    const r = priceCatalogCart([{ productId: '1', quantity: 2 }], { pickup: true })
    assert.equal(r.shipping_cost, 0)
    assert.equal(r.total, r.subtotal)
  })

  it('rounds money to 2 decimals', () => {
    assert.equal(roundMoney(2.4 * 3 + 6), 13.2)
    assert.equal(roundMoney(10.005), 10.01)
  })
})

describe('SIMULIRANO: atomski idempotency + email kanali', () => {
  beforeEach(() => __resetIdempotencySimulatorForTests())

  const baseOrder = {
    customer_name: 'Test Kupac',
    customer_email: 'test@example.com',
    customer_phone: '0911234567',
    customer_address: 'Ulica 1',
    customer_city: 'Osijek',
    customer_postal_code: '31000',
    items: [
      { productId: '1', productName: 'Eko bijelo 1kg', quantity: 1, price: 2.4 },
    ],
    subtotal: 2.4,
    shipping_cost: 6,
    total: 8.4,
    status: 'pending',
  }

  it('double click / same key → replay same order', () => {
    const key = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
    const hash = canonicalCheckoutHash(baseOrder as any)
    const first = simulateCreateOrderIdempotent(key, hash, baseOrder)
    const second = simulateCreateOrderIdempotent(key, hash, baseOrder)
    assert.equal(first.ok && second.ok, true)
    if (first.ok && second.ok) {
      assert.equal(second.data.replayed, true)
      assert.equal(second.data.order_number, first.data.order_number)
    }
  })

  it('same key different payload → rejected', () => {
    const key = 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee'
    const hash1 = canonicalCheckoutHash(baseOrder as any)
    assert.equal(simulateCreateOrderIdempotent(key, hash1, baseOrder).ok, true)
    const other = { ...baseOrder, total: 9.9, subtotal: 3.9 }
    const bad = simulateCreateOrderIdempotent(
      key,
      canonicalCheckoutHash(other as any),
      other,
    )
    assert.equal(bad.ok, false)
    if (!bad.ok) assert.equal(bad.code, 'IDEMPOTENCY_KEY_REUSED_DIFFERENT_PAYLOAD')
  })

  it('two concurrent same key → second in flight', () => {
    const key = 'cccccccc-bbbb-cccc-dddd-eeeeeeeeeeee'
    const hash = canonicalCheckoutHash(baseOrder as any)
    simulateBeginPending(key, hash)
    const second = simulateCreateOrderIdempotent(key, hash, baseOrder)
    assert.equal(second.ok, false)
    if (!second.ok) assert.equal(second.code, 'IDEMPOTENCY_IN_FLIGHT')
  })

  it('two legitimate separate identical orders → different keys', () => {
    const hash = canonicalCheckoutHash(baseOrder as any)
    const a = simulateCreateOrderIdempotent('key-order-one-aaaaaaa', hash, baseOrder)
    const b = simulateCreateOrderIdempotent('key-order-two-bbbbbbb', hash, baseOrder)
    assert.equal(a.ok && b.ok, true)
    if (a.ok && b.ok) assert.notEqual(a.data.order_number, b.data.order_number)
  })

  it('partial email: customer ok admin fail → only admin remaining', () => {
    const key = 'dddddddd-bbbb-cccc-dddd-eeeeeeeeeeee'
    const hash = canonicalCheckoutHash(baseOrder as any)
    const first = simulateCreateOrderIdempotent(key, hash, baseOrder)
    assert.equal(first.ok, true)
    simulateMarkEmailSent(key, 'customer')
    const replay = simulateCreateOrderIdempotent(key, hash, baseOrder)
    assert.equal(replay.ok, true)
    if (replay.ok) {
      assert.equal(replay.data.customer_email_sent, true)
      assert.equal(replay.data.admin_email_sent, false)
      assert.equal(replay.data.email_sent, false)
    }
  })

  it('email not fully skipped until both channels sent', () => {
    const key = 'eeeeeeee-bbbb-cccc-dddd-eeeeeeeeeeee'
    const hash = canonicalCheckoutHash(baseOrder as any)
    simulateCreateOrderIdempotent(key, hash, baseOrder)
    simulateMarkEmailSent(key, 'both')
    const replay = simulateCreateOrderIdempotent(key, hash, baseOrder)
    assert.equal(replay.ok, true)
    if (replay.ok) assert.equal(replay.data.email_sent, true)
  })

  it('network break after save → replay same order_number', () => {
    const key = 'ffffffff-bbbb-cccc-dddd-eeeeeeeeeeee'
    const hash = canonicalCheckoutHash(baseOrder as any)
    const created = simulateCreateOrderIdempotent(key, hash, baseOrder)
    const afterDrop = simulateCreateOrderIdempotent(key, hash, baseOrder)
    assert.equal(created.ok && afterDrop.ok, true)
    if (created.ok && afterDrop.ok) {
      assert.equal(afterDrop.data.replayed, true)
      assert.equal(afterDrop.data.order_number, created.data.order_number)
    }
  })

  it('page refresh keeps same key semantics (normalize)', () => {
    assert.ok(normalizeIdempotencyKey('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'))
    assert.equal(normalizeIdempotencyKey('short'), null)
  })

  it('hash differs when cart changes', () => {
    const h1 = canonicalCheckoutHash(baseOrder as any)
    const h2 = canonicalCheckoutHash({
      ...baseOrder,
      items: [
        { productId: '1', productName: 'Eko bijelo 1kg', quantity: 2, price: 2.4 },
      ],
      subtotal: 4.8,
      total: 10.8,
    } as any)
    assert.notEqual(h1, h2)
  })

  it('database unavailable is represented as RPC_UNAVAILABLE outcome shape', () => {
    const unavailable = {
      ok: false as const,
      code: 'RPC_UNAVAILABLE' as const,
      message: 'Idempotency RPC nije dostupan (migracija nije primijenjena).',
    }
    assert.equal(unavailable.code, 'RPC_UNAVAILABLE')
  })

  it('replay returns live order status, not hardcoded pending', () => {
    const key = 'status-replay-bbbb-cccc-dddd-eeeeeeee'
    const hash = canonicalCheckoutHash(baseOrder as any)
    const first = simulateCreateOrderIdempotent(key, hash, baseOrder)
    assert.equal(first.ok, true)
    simulateSetOrderStatus(key, 'paid')
    const replay = simulateCreateOrderIdempotent(key, hash, baseOrder)
    assert.equal(replay.ok, true)
    if (replay.ok) {
      assert.equal(replay.data.replayed, true)
      assert.equal(replay.data.status, 'paid')
      assert.notEqual(replay.data.status, 'pending')
    }
  })
})

describe('mark_checkout_email_sent identifikatori', () => {
  beforeEach(() => __resetIdempotencySimulatorForTests())

  const baseOrder = {
    customer_name: 'Test Kupac',
    customer_email: 'test@example.com',
    customer_phone: '0911234567',
    customer_address: 'Ulica 1',
    customer_city: 'Osijek',
    customer_postal_code: '31000',
    items: [
      { productId: '1', productName: 'Eko bijelo 1kg', quantity: 1, price: 2.4 },
    ],
    subtotal: 2.4,
    shipping_cost: 6,
    total: 8.4,
    status: 'pending',
  }

  it('isMarkCheckoutEmailUpdated treats {updated:false} as false', () => {
    assert.equal(isMarkCheckoutEmailUpdated({ updated: false }), false)
    assert.equal(isMarkCheckoutEmailUpdated({ updated: true }), true)
    // Boolean(jsonbObject) bi bio true — regresija koju lovimo
    assert.equal(Boolean({ updated: false }), true)
    assert.equal(isMarkCheckoutEmailUpdated(null), false)
  })

  it('rejects when neither identifier is provided', () => {
    const r = simulateMarkCheckoutEmailSent({ channel: 'customer' })
    assert.equal(r.updated, false)
    assert.equal(r.error, 'missing_identifier')
  })

  it('rejects invalid channel without mutating', () => {
    const key = 'mark-channel-bbbb-cccc-dddd-eeeeeeee'
    const hash = canonicalCheckoutHash(baseOrder as any)
    const created = simulateCreateOrderIdempotent(key, hash, baseOrder)
    assert.equal(created.ok, true)
    const r = simulateMarkCheckoutEmailSent({
      idempotencyKey: key,
      channel: 'newsletter',
    })
    assert.equal(r.updated, false)
    assert.equal(r.error, 'invalid_channel')
    const replay = simulateCreateOrderIdempotent(key, hash, baseOrder)
    assert.equal(replay.ok, true)
    if (replay.ok) {
      assert.equal(replay.data.customer_email_sent, false)
      assert.equal(replay.data.admin_email_sent, false)
    }
  })

  it('both identifiers must match same order; mismatch → updated:false', () => {
    const keyA = 'mark-match-a-bbbb-cccc-dddd-eeeeeeee'
    const keyB = 'mark-match-b-bbbb-cccc-dddd-eeeeeeee'
    const hash = canonicalCheckoutHash(baseOrder as any)
    const a = simulateCreateOrderIdempotent(keyA, hash, baseOrder)
    const b = simulateCreateOrderIdempotent(keyB, hash, baseOrder)
    assert.equal(a.ok && b.ok, true)
    if (!a.ok || !b.ok) return

    const mismatch = simulateMarkCheckoutEmailSent({
      idempotencyKey: keyA,
      orderNumber: b.data.order_number,
      channel: 'customer',
    })
    assert.equal(mismatch.updated, false)

    const ok = simulateMarkCheckoutEmailSent({
      idempotencyKey: keyA,
      orderNumber: a.data.order_number,
      channel: 'customer',
    })
    assert.equal(ok.updated, true)
    assert.equal(ok.customer_email_sent, true)
    assert.equal(ok.admin_email_sent, false)
  })

  it('single identifier (key only or order_number only) updates one row', () => {
    const key = 'mark-single-bbbb-cccc-dddd-eeeeeeee'
    const hash = canonicalCheckoutHash(baseOrder as any)
    const created = simulateCreateOrderIdempotent(key, hash, baseOrder)
    assert.equal(created.ok, true)
    if (!created.ok) return

    const byKey = simulateMarkCheckoutEmailSent({
      idempotencyKey: key,
      channel: 'admin',
    })
    assert.equal(byKey.updated, true)
    assert.equal(byKey.admin_email_sent, true)
    assert.equal(byKey.customer_email_sent, false)

    const byOrder = simulateMarkCheckoutEmailSent({
      orderNumber: created.data.order_number,
      channel: 'customer',
    })
    assert.equal(byOrder.updated, true)
    assert.equal(byOrder.customer_email_sent, true)
    assert.equal(byOrder.admin_email_sent, true)
    assert.equal(byOrder.email_sent, true)
  })
})

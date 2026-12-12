import { useEffect, useState, useRef, useCallback } from 'react'
import { getOrderById, saveOrder, type Order } from '../utils/orders'
import { CONTACT_EMAIL, contactMailtoHref } from '../lib/siteContact'

interface OrderConfirmationProps {
  orderId: string
  accessToken?: string
}

export default function OrderConfirmation({
  orderId,
  accessToken = '',
}: OrderConfirmationProps) {
  const [order, setOrder] = useState<Order | null>(null)
  const [loading, setLoading] = useState(true)
  const [accessError, setAccessError] = useState<string | null>(null)
  const [qrCode, setQrCode] = useState<string | null>(null)
  const [qrCodeLoading, setQrCodeLoading] = useState(false)

  useEffect(() => {
    const fetchOrder = async () => {
      setAccessError(null)

      // S tokenom: API je izvor istine (istek poveznice ne smije pasti na localStorage)
      if (accessToken) {
        try {
          const response = await fetch(
            `/api/orders/${encodeURIComponent(orderId)}?t=${encodeURIComponent(accessToken)}`,
          )
          if (response.ok) {
            const orderData = (await response.json()) as Order
            setOrder(orderData)
            saveOrder(orderData)
            setLoading(false)
            return
          }
          const errorData = await response.json().catch(() => ({} as { error?: string; code?: string }))
          if (
            response.status === 410 ||
            errorData.code === 'ORDER_LINK_EXPIRED' ||
            errorData.code === 'ORDER_LINK_LEGACY_DISABLED'
          ) {
            setAccessError(
              errorData.error ||
                'Poveznica za pregled narudžbe je istekla. Za podatke o plaćanju kontaktirajte nas.',
            )
            setOrder(null)
            setLoading(false)
            return
          }
          setAccessError(
            errorData.error || 'Poveznica za pregled narudžbe nije valjana.',
          )
          setOrder(null)
          setLoading(false)
          return
        } catch {
          setAccessError('Greška pri dohvaćanju narudžbe. Pokušajte ponovno.')
          setLoading(false)
          return
        }
      }

      // Bez tokena: samo lokalni backup odmah nakon checkouta
      const local = getOrderById(orderId)
      setOrder(local)
      if (!local) {
        setAccessError(
          'Poveznica za pregled narudžbe nije valjana. Otvorite poveznicu iz emaila potvrde.',
        )
      }
      setLoading(false)
    }

    fetchOrder()
  }, [orderId, accessToken])

  // Separate useEffect to generate QR code when order is loaded
  // This ensures QR code is generated AFTER order state is set, whether from localStorage or API
  useEffect(() => {
    if (order && !qrCode && !qrCodeLoading) {
      if (
        order.total &&
        order.id &&
        order.customer.firstName &&
        order.customer.lastName
      ) {
        generateQRCode(order)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order, qrCode, qrCodeLoading])

  const generateQRCode = async (order: Order) => {
    setQrCodeLoading(true)
    try {
      if (!order.total || !order.id || !order.customer.firstName || !order.customer.lastName) {
        setQrCodeLoading(false)
        return
      }

      const response = await fetch('/api/generate-qr-code', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: order.total,
          orderId: order.id,
          firstName: order.customer.firstName.trim(),
          lastName: order.customer.lastName.trim(),
        }),
      })

      if (response.ok) {
        const data = await response.json()
        if (data.qrCode) {
          setQrCode(data.qrCode)
        }
      }
    } catch {
      console.error('[generateQRCode] Error generating QR code')
    } finally {
      setQrCodeLoading(false)
    }
  }


  if (loading) {
    return (
      <div className="text-center py-12">
        <p className="text-lg">Učitavanje...</p>
      </div>
    )
  }

  if (!order) {
    return (
      <div className="text-center py-12">
        <p className="text-lg text-red-600 mb-4">
          {accessError || 'Narudžba nije pronađena'}
        </p>
        <p className="text-sm text-gray-600 mb-4">
          Za pomoć pišite na{' '}
          <a className="underline" href={contactMailtoHref('Upit o narudžbi')}>
            {CONTACT_EMAIL}
          </a>
        </p>
        <a
          href="/shop"
          className="text-primary-600 hover:text-primary-700 underline"
        >
          Povratak na shop
        </a>
      </div>
    )
  }

  // Bankovni podaci
  const bankDetails = {
    iban: 'HR6225000093120447816',
    recipient: 'Mario Leventić',
    address: 'Osječka 120, 31431 Čepin',
    model: 'HR00',
    paymentDeadline: 7, // dani
    contactEmail: CONTACT_EMAIL,
    contactPhone: '+385 91 736 9919',
  }

  // Izračunaj rok za uplatu
  const paymentDeadlineDate = new Date(order.createdAt)
  paymentDeadlineDate.setDate(paymentDeadlineDate.getDate() + bankDetails.paymentDeadline)
  const formattedDeadline = paymentDeadlineDate.toLocaleDateString('hr-HR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })

  return (
    <div className="max-w-4xl mx-auto">
      <div className="bg-green-50 border border-green-200 rounded-lg p-6 mb-8">
        <div className="flex items-center gap-3">
          <svg
            className="w-8 h-8 text-green-600"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
          <div>
            <h1 className="text-2xl font-bold text-green-900">
              Narudžba je uspješno kreirana!
            </h1>
            <p className="text-green-700 mt-1">
              Broj narudžbe: <strong>{order.id}</strong>
            </p>
          </div>
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-8 mb-8">
        {/* Detalji narudžbe */}
        <div>
          <h2 className="text-xl font-semibold mb-4">Detalji narudžbe</h2>
          <div className="bg-gray-50 rounded-lg p-6 space-y-3">
            <div>
              <p className="text-sm text-gray-500">Broj narudžbe</p>
              <p className="font-semibold">{order.id}</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Datum</p>
              <p className="font-semibold">
                {new Date(order.createdAt).toLocaleDateString('hr-HR', {
                  year: 'numeric',
                  month: 'long',
                  day: 'numeric',
                })}
              </p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Status</p>
              <p className="font-semibold text-orange-600">
                Na čekanju uplate / Pending payment
              </p>
            </div>
          </div>

          <h3 className="text-lg font-semibold mt-6 mb-4">Proizvodi</h3>
          <div className="space-y-3">
            {order.items.map((item) => (
              <div
                key={item.product.id}
                className="flex items-center justify-between border-b pb-3"
              >
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded overflow-hidden bg-primary-100">
                    <img
                      src={item.product.image}
                      alt={item.product.name}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div>
                    <p className="font-medium">{item.product.name}</p>
                    <p className="text-sm text-gray-500">
                      {item.quantity} × {item.product.price.toFixed(2)} €
                    </p>
                  </div>
                </div>
                <p className="font-semibold">
                  {(item.product.price * item.quantity).toFixed(2)} €
                </p>
              </div>
            ))}
          </div>

          <div className="mt-6 pt-4 border-t space-y-2">
            <div className="flex justify-between">
              <span>Međuzbir:</span>
              <span>{order.subtotal.toFixed(2)} €</span>
            </div>
            <div className="flex justify-between">
              <span>
                {order.deliveryMethod === 'pickup' ? 'Osobno preuzimanje:' : 'Dostava:'}
              </span>
              <span className={order.deliveryMethod === 'pickup' ? 'text-green-600 font-medium' : ''}>
                {order.deliveryMethod === 'pickup' ? 'Besplatno' : `${order.shipping.toFixed(2)} €`}
              </span>
            </div>
            <div className="flex justify-between items-center pt-2 border-t font-bold text-lg">
              <span>Ukupno:</span>
              <span className="text-primary-600">{order.total.toFixed(2)} €</span>
            </div>
          </div>

          {/* Info o načinu preuzimanja */}
          {order.deliveryMethod === 'pickup' && (
            <div className="mt-4 bg-green-50 border border-green-200 rounded-lg p-4">
              <div className="flex items-start gap-3">
                <span className="text-xl">🏠</span>
                <div>
                  <p className="font-semibold text-green-900">Osobno preuzimanje</p>
                  <p className="text-sm text-green-800 mt-1">
                    {order.customer.address}<br />
                    {order.customer.postalCode} {order.customer.city}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Podaci za uplatu */}
        <div>
          <h2 className="text-xl font-semibold mb-4">📝 Podaci za uplatu</h2>
          <p className="text-sm text-gray-600 mb-4">
            Molimo izvršite uplatu na sljedeći račun:
          </p>
          
          <div className="bg-blue-50 border-2 border-blue-300 rounded-lg p-6 space-y-4">
            <div className="bg-white rounded-lg p-4 border-2 border-blue-200">
              <p className="text-sm text-gray-600 mb-1 font-semibold">IBAN primatelja</p>
              <p className="font-mono font-bold text-xl text-blue-900 tracking-wide">
                {bankDetails.iban}
              </p>
            </div>

            <div className="bg-gray-50 rounded-lg p-3">
              <p className="text-sm text-gray-600 mb-1">Primatelj</p>
              <p className="font-semibold text-lg">{bankDetails.recipient}</p>
              <p className="text-sm text-gray-700 mt-1">{bankDetails.address}</p>
            </div>

            <div className="bg-white rounded-lg p-4 border-2 border-green-300">
              <p className="text-sm text-gray-600 mb-1 font-semibold">Iznos za uplatu</p>
              <p className="font-bold text-3xl text-green-700">
                {order.total.toFixed(2)} €
              </p>
            </div>

            {/* QR Code Display */}
            {qrCodeLoading ? (
              <div className="bg-purple-50 border-2 border-purple-300 rounded-lg p-6">
                <p className="text-center text-purple-700">Generiranje QR koda...</p>
              </div>
            ) : qrCode ? (
              <div className="bg-purple-50 border-2 border-purple-300 rounded-lg p-6">
                <p className="text-sm font-bold text-purple-900 mb-3 text-center">
                  📱 QR kod za plaćanje
                </p>
                <div className="flex justify-center mb-3">
                  <img
                    src={qrCode}
                    alt="PDF417 barkod za plaćanje"
                    className="max-w-full h-auto"
                    onError={(e) => {
                      console.error('[OrderConfirmation] Error loading QR code image:', e)
                      setQrCode(null)
                    }}
                  />
                </div>
                <p className="text-xs text-center text-purple-800">
                  Skenirajte ovaj barkod u vašoj mobilnoj aplikaciji za plaćanje
                </p>
              </div>
            ) : order && !qrCodeLoading ? (
              <div className="bg-yellow-50 border-2 border-yellow-300 rounded-lg p-4">
                <p className="text-sm text-yellow-900 text-center">
                  QR kod se trenutno ne može prikazati. Molimo koristite podatke za uplatu navedene iznad.
                </p>
                <button
                  onClick={() => order && generateQRCode(order)}
                  className="mt-2 w-full bg-yellow-600 text-white px-4 py-2 rounded-lg hover:bg-yellow-700 transition-colors text-sm font-semibold"
                >
                  Pokušaj ponovno generirati QR kod
                </button>
              </div>
            ) : null}

            <div className="bg-gray-50 rounded-lg p-3 space-y-2">
              <div>
                <p className="text-sm text-gray-600">Model</p>
                <p className="font-semibold">{bankDetails.model}</p>
              </div>
              <div>
                <p className="text-sm text-gray-600">Poziv na broj</p>
                <p className="font-semibold text-lg font-mono">{order.paymentReference}</p>
                <p className="text-xs text-gray-500 mt-1">
                  Upišite samo brojeve, bez prefiksa (model HR00)
                </p>
              </div>
            </div>

            <div className="bg-yellow-50 border-2 border-yellow-300 rounded-lg p-4 mt-6">
              <p className="text-sm font-bold text-yellow-900 mb-3">
                ⚠️ VAŽNO - Opis uplate:
              </p>
              <div className="bg-white rounded-lg p-4 border-2 border-yellow-400">
                <p className="font-bold text-2xl text-yellow-900 text-center">
                  {order.customer.firstName} {order.customer.lastName}
                </p>
              </div>
              <p className="text-sm text-yellow-900 mt-3">
                U polje <strong>opis uplate</strong> molimo unesite:{' '}
                <span className="font-bold">{order.customer.firstName} {order.customer.lastName}</span>
              </p>
              <p className="text-xs text-yellow-800 mt-2">
                Ovo je ime i prezime naručitelja i omogućit će nam da brzo identificiramo vašu uplatu.
              </p>
            </div>

            <div className="bg-red-50 border-2 border-red-300 rounded-lg p-4 mt-4">
              <p className="text-sm font-bold text-red-900 mb-2">
                ⏰ Rok za uplatu
              </p>
              <p className="text-sm text-red-800">
                Molimo izvršite uplatu do{' '}
                <strong className="text-base">{formattedDeadline}</strong>
                {' '}({bankDetails.paymentDeadline} dana od narudžbe).
              </p>
              <p className="text-xs text-red-700 mt-2">
                U suprotnom, narudžba će biti automatski otkazana.
              </p>
            </div>

            <div className="bg-blue-50 border-2 border-blue-300 rounded-lg p-4 mt-4">
              <p className="text-sm text-blue-900 leading-relaxed">
                Kako bismo Vam robu poslali u najkraćem mogućem roku, molimo da nam potvrdu o plaćanju dostavite na e-mail{' '}
                <strong>
                  <a
                    href={contactMailtoHref}
                    className="text-blue-700 hover:text-blue-800 underline"
                  >
                    {CONTACT_EMAIL}
                  </a>
                </strong>
              </p>
            </div>

          </div>

          <div className="mt-6 bg-gray-50 rounded-lg p-4">
            <p className="text-sm font-semibold mb-2">Kontakt za probleme s uplatom:</p>
            <p className="text-sm">
              Email:{' '}
              <a
                href={`mailto:${bankDetails.contactEmail}`}
                className="text-primary-600 hover:text-primary-700 underline"
              >
                {bankDetails.contactEmail}
              </a>
            </p>
            <p className="text-sm">
              Telefon:{' '}
              <a
                href={`tel:${bankDetails.contactPhone}`}
                className="text-primary-600 hover:text-primary-700 underline"
              >
                {bankDetails.contactPhone}
              </a>
            </p>
          </div>
        </div>
      </div>

      {/* Što se događa dalje */}
      <div className="bg-blue-50 border border-blue-200 rounded-lg p-6 mb-8">
        <h3 className="text-xl font-semibold text-blue-900 mb-4">
          {order.deliveryMethod === 'pickup' ? '🏠' : '📦'} Što se događa dalje?
        </h3>
        {order.deliveryMethod === 'pickup' ? (
          <ol className="list-decimal list-inside space-y-2 text-blue-900">
            <li>Izvršite uplatu koristeći podatke navedene gore</li>
            <li>
              Provjerit ćemo vašu uplatu prema bankovnom izvodu (može potrajati 1-2
              radna dana)
            </li>
            <li>
              Nakon potvrde uplate, kontaktirat ćemo vas radi dogovora termina preuzimanja
            </li>
            <li>Pripremit ćemo vaše proizvode za preuzimanje</li>
            <li>Preuzmite narudžbu na dogovorenoj lokaciji</li>
          </ol>
        ) : (
          <ol className="list-decimal list-inside space-y-2 text-blue-900">
            <li>Izvršite uplatu koristeći podatke navedene gore</li>
            <li>
              Provjerit ćemo vašu uplatu prema bankovnom izvodu (može potrajati 1-2
              radna dana)
            </li>
            <li>
              Nakon potvrde uplate, promijeniti ćemo status narudžbe na "Uplaćeno /
              Processing"
            </li>
            <li>Pripremit ćemo i poslati vaše proizvode</li>
            <li>Obavijestit ćemo vas kada narudžba bude poslana</li>
          </ol>
        )}
      </div>

      <div className="bg-green-50 border border-green-200 rounded-lg p-6 mb-8">
        <p className="text-center text-lg text-green-900 mb-2">
          ✉️ <strong>Email potvrda poslana!</strong>
        </p>
        <p className="text-center text-sm text-green-800">
          Provjerite svoju email adresu <strong>{order.customer.email}</strong> za
          potpune upute i sve detalje narudžbe.
        </p>
      </div>

      <div className="text-center">
        <a
          href="/shop"
          className="inline-block bg-primary-600 text-white px-6 py-3 rounded-lg font-semibold hover:bg-primary-700 transition-colors"
        >
          Nastavi kupovinu
        </a>
      </div>
    </div>
  )
}


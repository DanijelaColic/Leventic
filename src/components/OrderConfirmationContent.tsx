import { useEffect, useState } from 'react'
import OrderConfirmation from './OrderConfirmation'

// Force rebuild - Updated at 14:40
export default function OrderConfirmationContent() {
  // Initialize orderId as null, will be set in useEffect
  // This ensures it works correctly with client:only="react"
  const [orderId, setOrderId] = useState<string | null>(null)
  const [accessToken, setAccessToken] = useState('')
  const [isInitialized, setIsInitialized] = useState(false)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const id = params.get('orderId')
    const token = params.get('t') || ''

    if (id) {
      setOrderId(id)
      setAccessToken(token)
    } else {
      setOrderId(null)
    }

    setIsInitialized(true)
  }, [])

  if (!isInitialized) {
    return (
      <div className="text-center py-12">
        <p className="text-lg">Učitavanje...</p>
      </div>
    )
  }

  if (!orderId) {
    return (
      <div className="text-center py-12">
        <p className="text-lg text-red-600 mb-4">
          Broj narudžbe nije pronađen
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

  return <OrderConfirmation orderId={orderId} accessToken={accessToken} />
}




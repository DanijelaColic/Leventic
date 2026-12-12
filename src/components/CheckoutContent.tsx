import CheckoutForm from './CheckoutForm'

export default function CheckoutContent() {
  const handleOrderComplete = (id: string, accessToken: string) => {
    const params = new URLSearchParams({ orderId: id, t: accessToken })
    window.location.href = `/order-confirmation?${params.toString()}`
  }

  return <CheckoutForm onOrderComplete={handleOrderComplete} />
}


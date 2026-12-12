import React, { useState, useEffect } from 'react'
import AdminAuth from './AdminAuth'
import AdminLayout from './AdminLayout'
import ProductsManager from './ProductsManager'
import OrdersManager from './OrdersManager'
import SettingsManager from './SettingsManager'

export default function AdminDashboard() {
  const [authState, setAuthState] = useState<'loading' | 'in' | 'out'>('loading')
  const [currentPage, setCurrentPage] = useState<
    'products' | 'orders' | 'settings'
  >('orders')

  // Provjera sesije na serveru — lokalni sessionStorage više nije dokaz prijave
  useEffect(() => {
    let cancelled = false
    fetch('/api/admin/session')
      .then((response) => {
        if (!cancelled) setAuthState(response.ok ? 'in' : 'out')
      })
      .catch(() => {
        if (!cancelled) setAuthState('out')
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Praćenje promjene hash-a u URL-u za navigaciju
  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash.replace('#', '')
      if (hash === 'products' || hash === 'orders' || hash === 'settings') {
        setCurrentPage(hash)
      } else if (!hash) {
        // Ako nema hash-a, postavi default na orders i dodaj hash u URL
        setCurrentPage('orders')
        window.location.hash = 'orders'
      }
    }

    handleHashChange() // Pozovi odmah da postavi početnu stranicu
    window.addEventListener('hashchange', handleHashChange)

    return () => {
      window.removeEventListener('hashchange', handleHashChange)
    }
  }, [])

  const handleLogin = () => {
    setAuthState('in')
  }

  const handleLogout = async () => {
    await fetch('/api/admin/logout', { method: 'POST' })
    setAuthState('out')
  }

  if (authState === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center text-gray-600">
        Učitavanje...
      </div>
    )
  }

  if (authState !== 'in') {
    return <AdminAuth onLogin={handleLogin} />
  }

  // Renderiranje trenutne stranice
  const renderPage = () => {
    switch (currentPage) {
      case 'products':
        return <ProductsManager />
      case 'orders':
        return <OrdersManager />
      case 'settings':
        return <SettingsManager />
      default:
        return <OrdersManager />
    }
  }

  return (
    <AdminLayout currentPage={currentPage} onLogout={handleLogout}>
      {renderPage()}
    </AdminLayout>
  )
}


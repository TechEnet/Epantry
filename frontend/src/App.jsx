import { lazy, Suspense, useLayoutEffect } from 'react'
import {
  Navigate,
  useLocation,
} from 'react-router-dom'

import ScrollToTop from './components/common/ScrollToTop'
import Footer from './components/layout/Footer'
import Navbar from './components/layout/Navbar'

import {
  ADMIN_ACCESS_STATUSES,
  useAdmin,
} from './features/admin/context/AdminContext'

import {
  useAuth,
} from './features/auth/context/AuthContext'

import RouteLoading from './features/system/components/RouteLoading'
import AppRoutes from './routes/AppRoutes'
import { applyRouteSeo } from './features/seo/pageSeo'
import MfaVerificationNotice from './features/auth/components/MfaVerificationNotice'
import CookieConsentManager from './features/cookieConsent/CookieConsentManager'
import WebsiteAnalyticsTracker from './features/websiteAnalytics/WebsiteAnalyticsTracker'

// SEO M0: only known public content routes are eligible for indexing.
// This is not an authorization check. Existing route guards remain responsible
// for access control. Dynamic content validity is handled in the next SEO phase.
const PUBLIC_INDEXABLE_ROUTES = [
  /^\/$/,
  /^\/(?:about|privacy-policy|terms|grocery|brands|recipes|beverages|community|learn|login|register)$/i,
  /^\/grocery\/(?:category|product)\/[^/]+$/i,
  /^\/brands\/[^/]+(?:\/products\/[^/]+\/history)?$/i,
  /^\/recipes\/[^/]+(?:\/history)?$/i,
  /^\/(?:ingredients|promotions|creators|dish-passports)\/[^/]+$/i,
  /^\/explore\/countries\/[^/]+$/i,
  /^\/explore\/host-listings$/i,
  /^\/community\/[^/]+$/i,
]

const PUBLIC_UTILITY_ROUTES = new Set([
  '/grocery/search-results',
  '/recipes/what-should-we-cook',
  '/recipes/what-should-we-cook/history',
  '/community/shared',
])

function isIndexablePath(pathname) {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (PUBLIC_UTILITY_ROUTES.has(path.toLowerCase())) return false
  return PUBLIC_INDEXABLE_ROUTES.some((pattern) => pattern.test(path))
}

function RouteIndexingPolicy() {
  const { pathname, search } = useLocation()

  useLayoutEffect(() => {
    // Do not emit a blanket noindex in index.html: Google may skip JS rendering.
    // Vercel also sends noindex headers for known private/utility URL families.
    const legacyListingDetail = pathname.replace(/\/+$/, '').toLowerCase() === '/explore/host-listings' && new URLSearchParams(search).has('item')
    // Only clean public auth entry URLs are eligible; returnTo can carry invitation context.
    const authEntryWithQuery = /^\/(?:login|register)\/?$/i.test(pathname) && Boolean(search)
    const indexable = isIndexablePath(pathname) && !legacyListingDetail && !authEntryWithQuery
    applyRouteSeo(pathname, indexable)
    const existing = document.head.querySelector('meta[data-epantry-route-robots]')
    if (indexable) {
      existing?.remove()
      return
    }

    const meta = existing || document.createElement('meta')
    meta.setAttribute('name', 'robots')
    meta.setAttribute('content', 'noindex, nofollow')
    meta.setAttribute('data-epantry-route-robots', '')
    if (!existing) document.head.appendChild(meta)
  }, [pathname, search])

  return null
}

const AdminObservabilityPage = lazy(() => import('./features/hardening/pages/AdminObservabilityPage'))
const AdminPrivacyOpsPage = lazy(() => import('./features/hardening/pages/AdminPrivacyOpsPage'))
const CustomerPrivacyPage = lazy(() => import('./features/hardening/pages/CustomerPrivacyPage'))

const M20_ROUTES =
  Object.freeze({
    customerPrivacy:
      '/account/privacy',

    adminPrivacy:
      '/admin/privacy',

    adminObservability:
      '/admin/observability',
  })

function M20ApplicationFrame({
  children,
}) {
  return (
    <div className="app-frame text-stone-900">
      <ScrollToTop />

      <Navbar />

      <div className="app-content">
        {children}
      </div>

      <Footer />
    </div>
  )
}

function AppContent() {
  const location =
    useLocation()

  const {
    isAuthenticated,
    isBootstrapping,
    customerEnabled,
  } =
    useAuth()

  const {
    adminStatus,
    hasAdminAccess,
    isAdminMfaRequired,
    hasAnyAdminPermission,
  } =
    useAdmin()

  if (
    location.pathname ===
    M20_ROUTES.customerPrivacy
  ) {
    if (
      isBootstrapping
    ) {
      return (
        <RouteLoading />
      )
    }

    if (
      !isAuthenticated
    ) {
      return (
        <Navigate
          to="/login"
          replace
        />
      )
    }

    if (
      customerEnabled !==
      true
    ) {
      return (
        <Navigate
          to="/"
          replace
        />
      )
    }

    return (
      <M20ApplicationFrame>
        <Suspense fallback={<RouteLoading />}>
          <CustomerPrivacyPage />
        </Suspense>
      </M20ApplicationFrame>
    )
  }

  const isM20AdminRoute =
    location.pathname ===
      M20_ROUTES.adminPrivacy ||
    location.pathname ===
      M20_ROUTES.adminObservability

  if (
    isM20AdminRoute
  ) {
    if (
      isBootstrapping ||
      adminStatus ===
        ADMIN_ACCESS_STATUSES.IDLE ||
      adminStatus ===
        ADMIN_ACCESS_STATUSES.LOADING
    ) {
      return (
        <RouteLoading />
      )
    }

    if (
      !isAuthenticated
    ) {
      return (
        <Navigate
          to="/login"
          replace
        />
      )
    }

    if (
      isAdminMfaRequired
    ) {
      return (
        <Navigate
          to="/account/security/verify"
          state={{ returnTo: `${location.pathname}${location.search}${location.hash}` }}
          replace
        />
      )
    }

    const canReadM20Ops =
      hasAdminAccess &&
      hasAnyAdminPermission([
        'admin.audit.read',
        'trust_safety.read',
      ])

    if (
      !canReadM20Ops
    ) {
      return (
        <Navigate
          to="/admin"
          replace
        />
      )
    }

    return (
      <M20ApplicationFrame>
        <Suspense fallback={<RouteLoading />}>
        {location.pathname ===
        M20_ROUTES.adminPrivacy ? (
          <AdminPrivacyOpsPage />
        ) : (
          <AdminObservabilityPage />
        )}
        </Suspense>
      </M20ApplicationFrame>
    )
  }

  return (
    <AppRoutes />
  )
}
// Mounted once outside individual routes, so errors on any Host or Admin
// screen can offer the same clickable verification route.
export default function App() {
  return (
    <>
      <RouteIndexingPolicy />
      <MfaVerificationNotice />
      <AppContent />
      <CookieConsentManager />
      <WebsiteAnalyticsTracker />
    </>
  )
}

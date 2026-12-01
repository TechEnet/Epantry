import axios from 'axios'

import {
  clientEnv,
} from '../config/env'

/*
|--------------------------------------------------------------------------
| API Base URL
|--------------------------------------------------------------------------
|
| Development:
|
| Browser → Vite /api/v1
| Vite → Backend
|
| Production:
|
| Browser → configured API URL
|
*/

const apiBaseUrl =
  import.meta.env.DEV
    ? '/api/v1'
    : clientEnv.VITE_API_URL

export const API_AUTH_SESSION_INVALIDATED_EVENT =
  'epantry:auth-session-invalidated'

export const API_CUSTOMER_ACCESS_REQUIRED_EVENT =
  'epantry:customer-access-required'

export const API_NETWORK_ISSUE_EVENT =
  'epantry:network-issue'

export const API_NETWORK_RECOVERED_EVENT =
  'epantry:network-recovered'

export const API_MFA_VERIFICATION_REQUIRED_EVENT =
  'epantry:mfa-verification-required'

let networkIssueActive =
  false

/*
|--------------------------------------------------------------------------
| Axios Client
|--------------------------------------------------------------------------
*/

export const apiClient =
  axios.create({
    baseURL:
      apiBaseUrl,

    timeout:
      15000,

    headers: {
      'Content-Type':
        'application/json',
    },

    withCredentials:
      true,
  })

/*
|--------------------------------------------------------------------------|
| Read timeout for a sleeping Render Free backend
|--------------------------------------------------------------------------|
| Render Free can take approximately one minute to cold start. Extend only
| ordinary GET requests without an explicit timeout in production. POST,
| PATCH, DELETE, payment and auth mutations keep their existing timeouts.
| This changes waiting, not server throughput or rate-limit enforcement.
*/
const productionReadTimeoutMs =
  Number.isFinite(Number(import.meta.env.VITE_API_READ_TIMEOUT_MS)) &&
  Number(import.meta.env.VITE_API_READ_TIMEOUT_MS) >= 15000 &&
  Number(import.meta.env.VITE_API_READ_TIMEOUT_MS) <= 90000
    ? Number(import.meta.env.VITE_API_READ_TIMEOUT_MS)
    : 65000

apiClient.interceptors.request.use((config) => {
  const method = String(config.method || 'get').toLowerCase()

  if (method === 'get' && (config.data === undefined || config.data === null)) {
    // Bodyless GETs do not need Content-Type: application/json. Omitting it
    // avoids unnecessary CORS preflight traffic on cross-origin deployments.
    if (typeof config.headers?.delete === 'function') {
      config.headers.delete('Content-Type')
    } else if (config.headers) {
      delete config.headers['Content-Type']
      delete config.headers['content-type']
    }
  }

  if (
    import.meta.env.PROD &&
    method === 'get' &&
    config.timeout === apiClient.defaults.timeout
  ) {
    config.timeout = productionReadTimeoutMs
  }
  return config
})

/*
|--------------------------------------------------------------------------|
| Request Metadata
|--------------------------------------------------------------------------|
*/

function getRequestUrl(
  error,
) {
  return String(
    error?.config?.url ||
      '',
  )
}

function getRequestMethod(
  error,
) {
  const method =
    String(
      error?.config?.method ||
        '',
    )
      .trim()
      .toUpperCase()

  return method ||
    null
}

// Browsable catalogue pages are public in every account mode. This list
// mirrors the unguarded public routes in AppRoutes.jsx and intentionally
// excludes checkout, orders, pantry, dashboard and personal account routes.
function isPublicBrowsingPath(pathname) {
  const path = String(pathname || '')
  if ([
    '/', '/grocery', '/brands', '/recipes', '/about',
    '/community', '/learn',
  ].includes(path)) return true

  return [
    '/grocery/', '/brands/', '/recipes/', '/community/',
    '/promotions/', '/creators/', '/dish-passports/',
    '/explore/host-listings',
  ].some(prefix => path.startsWith(prefix))
}

/*
|--------------------------------------------------------------------------
| Normalize API Path
|--------------------------------------------------------------------------
|
| error.config.url may be:
|
| /auth/session
|
| or:
|
| /api/v1/auth/session
|
| Normalize both to:
|
| /auth/session
|
*/

function normalizeRequestPath(
  requestUrl,
) {
  const value =
    String(
      requestUrl ||
        '',
    ).trim()

  if (!value) {
    return ''
  }

  let pathname =
    value

  try {
    const base =
      typeof window !==
      'undefined'
        ? window.location.origin
        : 'http://localhost'

    pathname =
      new URL(
        value,
        base,
      ).pathname
  } catch {
    pathname =
      value.split(
        '?',
      )[0]
  }

  return pathname.replace(
    /^\/api\/v1(?=\/|$)/,
    '',
  )
}

/*
|--------------------------------------------------------------------------
| Credential Exchange 401s
|--------------------------------------------------------------------------
|
| These endpoints may legitimately return 401 because a NEW credential
| supplied by the user is invalid/stale.
|
| That does NOT necessarily mean an already-existing EPANTRY HttpOnly
| session is invalid.
|
| Especially important:
|
| POST /auth/reauth
|
| A failed step-up attempt must not destroy the existing valid session.
|
*/

const CREDENTIAL_EXCHANGE_PATHS =
  new Set([
    '/auth/csrf',
    '/auth/session',
    '/auth/reauth',
    '/auth/register/request-otp',
    '/auth/register/verify-email',
    '/auth/register/complete',
  ])

/*
|--------------------------------------------------------------------------
| Session-invalidating 401 Messages
|--------------------------------------------------------------------------
|
| Only the authentication middleware owns session-invalid/expired meaning.
| Domain services may also use HTTP 401 for a missing domain actor/context;
| those responses must NOT destroy an otherwise-valid EPANTRY session.
|
*/

const SESSION_INVALIDATION_MESSAGES =
  new Set([
    'Authentication required.',
    'Your session is invalid or has expired. Please sign in again.',
  ])

/*
|--------------------------------------------------------------------------
| Should Current Session Be Invalidated?
|--------------------------------------------------------------------------
*/

function shouldInvalidateCurrentSession({
  error,
  status,
  requestUrl,
}) {
  if (
    status !==
    401
  ) {
    return false
  }

  if (
    typeof window ===
    'undefined'
  ) {
    return false
  }

  /*
  |--------------------------------------------------------------------------
  | Optional Per-request Escape Hatch
  |--------------------------------------------------------------------------
  |
  | Future credential exchanges may explicitly use:
  |
  | skipAuthSessionInvalidation: true
  |
  */

  if (
    error?.config
      ?.skipAuthSessionInvalidation ===
    true
  ) {
    return false
  }

  const requestPath =
    normalizeRequestPath(
      requestUrl,
    )

  if (
    CREDENTIAL_EXCHANGE_PATHS.has(
      requestPath,
    )
  ) {
    return false
  }

  const responseMessage =
    String(
      error?.response?.data
        ?.message ||
        '',
    ).trim()

  return SESSION_INVALIDATION_MESSAGES.has(
    responseMessage,
  )
}

/*
|--------------------------------------------------------------------------
| Response / Error Normalization
|--------------------------------------------------------------------------
*/

apiClient.interceptors.response.use(
  (
    response,
  ) => {
    if (
      networkIssueActive &&
      typeof window !==
        'undefined' &&
      (
        typeof navigator ===
          'undefined' ||
        navigator.onLine !==
          false
      )
    ) {
      networkIssueActive =
        false

      window.dispatchEvent(
        new CustomEvent(
          API_NETWORK_RECOVERED_EVENT,
        ),
      )
    }

    return response
  },

  (
    error,
  ) => {
    const status =
      error.response?.status ??
      null

    const requestUrl =
      getRequestUrl(
        error,
      )

    const requestMethod =
      getRequestMethod(
        error,
      )

    const offline =
      status === null &&
      typeof navigator !==
        'undefined' &&
      navigator.onLine ===
        false

    const timedOut =
      error.code ===
        'ECONNABORTED' ||
      error.code ===
        'ETIMEDOUT'

    const retryable =
      offline ||
      timedOut ||
      [
        502,
        503,
        504,
      ].includes(
        status,
      )

    if (
      offline &&
      typeof window !==
        'undefined'
    ) {
      networkIssueActive =
        true

      window.dispatchEvent(
        new CustomEvent(
          API_NETWORK_ISSUE_EVENT,
        ),
      )
    }

    const normalizedError = {
      status,

      code:
        offline
          ? 'NETWORK_OFFLINE'
          : error.code ||
            null,

      message:
        offline
          ? 'You appear to be offline. Reconnect and retry this action.'
          : timedOut
            ? 'The request timed out. Check your connection and retry.'
            : error.response?.data
                ?.message ||
              error.message ||
              'Something went wrong',

      offline,

      retryable,

      requestId:
        error.response?.data
          ?.requestId ||
        error.response?.headers?.[
          'x-request-id'
        ] ||
        null,

      errors:
        Array.isArray(
          error.response?.data
            ?.errors,
        )
          ? error.response
              .data
              .errors
          : [],

      requestUrl:
        requestUrl ||
        null,

      requestMethod,
    }

    /*
    |--------------------------------------------------------------------------
    | Global Session Invalidation
    |--------------------------------------------------------------------------
    |
    | Protected endpoint 401:
    |
    | Server session is invalid/expired
    | → AuthContext clears current user.
    |
    | Credential exchange 401:
    |
    | New credential attempt failed
    | → existing session remains untouched.
    |
    */

    const customerContextRequired =
      status ===
        403 &&
      normalizedError.errors.some(
        (entry) =>
          entry?.code ===
          'AUTH_CUSTOMER_CONTEXT_REQUIRED',
      )

    // A public catalogue page can fetch optional Customer-only data in the
    // background. A GET 403 must not eject a Host from Home / Grocery /
    // Recipes / Product details. Explicit mutations and protected routes
    // still retain the existing Customer access boundary.
    const publicBrowsingLocation =
      typeof window !== 'undefined' &&
      isPublicBrowsingPath(window.location.pathname)

    if (
      customerContextRequired &&
      typeof window !== 'undefined' &&
      !(publicBrowsingLocation && requestMethod === 'GET')
    ) {
      window.dispatchEvent(
        new CustomEvent(
          API_CUSTOMER_ACCESS_REQUIRED_EVENT,
          {
            detail: {
              returnTo:
                `${window.location.pathname}${window.location.search}${window.location.hash}`,
            },
          },
        ),
      )
    }

    // A 428 step-up challenge must never sign the user out. Offer a
    // secure verification link on the current screen for Host/Admin actions.
    const mfaVerificationRequired =
      status === 428 &&
      (
        normalizedError.errors.some((entry) =>
          entry?.code === 'AUTH_MFA_REQUIRED' ||
          entry?.code === 'AUTH_RECENT_REQUIRED'
        ) ||
        /recent multi-factor authentication is required/i.test(
          normalizedError.message,
        )
      )

    if (
      mfaVerificationRequired &&
      typeof window !== 'undefined'
    ) {
      window.dispatchEvent(
        new CustomEvent(
          API_MFA_VERIFICATION_REQUIRED_EVENT,
          {
            detail: {
              returnTo:
                `${window.location.pathname}${window.location.search}${window.location.hash}`,
            },
          },
        ),
      )
    }

    if (
      shouldInvalidateCurrentSession({
        error,

        status,

        requestUrl,
      })
    ) {
      window.dispatchEvent(
        new CustomEvent(
          API_AUTH_SESSION_INVALIDATED_EVENT,

          {
            detail: {
              status,

              requestUrl:
                requestUrl ||
                null,

              requestMethod,
            },
          },
        ),
      )
    }

    return Promise.reject(
      normalizedError,
    )
  },
)

// Public browse reads only. Opt-in at the public service call sites below;
// do not use for account, orders, carts, prices/stock quotes or mutations.
const publicBrowseCache = new Map()
const publicBrowsePending = new Map()
const PUBLIC_BROWSE_TTL = 30_000
const PUBLIC_BROWSE_MAX = 120
let publicBrowseEpoch = 0
const publicBrowsePath = /^(?:\/catalog\/products(?:\/[^/?]+)?|\/catalog\/categories\/[^/?]+\/products|\/recipes(?:\/[^/?]+(?:\/(?:scale|discovery|food-intelligence))?)?|\/products\/[a-f0-9]{24}\/food-intelligence|\/public\/host-listings(?:\/(?:[a-f0-9]{24}|by-slug\/[^/?]+))?)$/i

function clearPublicBrowse() {
  publicBrowseEpoch += 1
  publicBrowseCache.clear()
  publicBrowsePending.clear()
}

export function getPublicBrowse(path, options = {}) {
  // Never share a request with custom credentials, cancellation, headers,
  // or other request-specific options. Only simple published reads opt in.
  if (!publicBrowsePath.test(path) || Object.keys(options).some(key => key !== 'params')) {
    return apiClient.get(path, options)
  }
  const params = Object.entries(options.params || {}).sort(([a], [b]) => a.localeCompare(b))
  if (params.some(([, value]) => value != null && !['string', 'number', 'boolean'].includes(typeof value))) {
    return apiClient.get(path, options)
  }
  const key = JSON.stringify([path, params])
  const cached = publicBrowseCache.get(key)
  if (cached && cached.expires > Date.now()) return Promise.resolve({ data: structuredClone(cached.data) })
  if (cached) publicBrowseCache.delete(key)
  const pending = publicBrowsePending.get(key)
  if (pending) return pending.then(data => ({ data: structuredClone(data) }))
  const epoch = publicBrowseEpoch
  const task = apiClient.get(path, options).then(response => {
    const cacheControl = String(response.headers?.['cache-control'] || '')
    const data = response.data
    // Never keep failed, private or explicitly non-cacheable responses.
    if (epoch === publicBrowseEpoch && response.status === 200 && data != null && data.success !== false &&
        !/(?:no-store|no-cache|private)/i.test(cacheControl)) {
      publicBrowseCache.set(key, { data, expires: Date.now() + PUBLIC_BROWSE_TTL })
      while (publicBrowseCache.size > PUBLIC_BROWSE_MAX) publicBrowseCache.delete(publicBrowseCache.keys().next().value)
    }
    return data
  }).finally(() => {
    if (publicBrowsePending.get(key) === task) publicBrowsePending.delete(key)
  })
  publicBrowsePending.set(key, task)
  return task.then(data => ({ data: structuredClone(data) }))
}

// A successful catalog/governance write in this tab invalidates these snapshots.
// Account changes also invalidate the public cache. No private response is stored.
apiClient.interceptors.response.use(response => {
  const method = String(response.config?.method || 'get').toLowerCase()
  const url = String(response.config?.url || '')
  if (method !== 'get' && /^\/(?:admin|host|auth|catalog|recipes|community)(?:\/|$)/.test(url)) clearPublicBrowse()
  if (method !== 'get' && /^\/auth\/(?:login|logout|register|session)(?:\/|$)/.test(url) && typeof window !== 'undefined') {
    window.dispatchEvent(new Event('epantry:public-food-mode-invalidated'))
  }
  return response
})

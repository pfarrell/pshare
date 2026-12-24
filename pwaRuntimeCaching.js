// Workbox runtime caching rules for the PWA service worker (vite.config.js).
// First match wins, so the NetworkOnly exceptions must stay ahead of the
// catch-all /pshare/api/ rule at the end.
export const runtimeCaching = [
  {
    urlPattern: /\/pshare\/stream\//,
    handler: 'NetworkOnly',
  },
  {
    // Admin endpoints are all live, mutable state (upload queue polling,
    // search) for a single admin user — never serve them stale. The admin
    // log viewer's GET /log/admin is not under /admin/; the catch-all rule
    // below keeps it live.
    urlPattern: /\/pshare\/api\/admin\//,
    handler: 'NetworkOnly',
  },
  {
    // Spotify access tokens expire hourly and connection status changes
    // on the OAuth redirect — a cached answer is wrong. Must stay ahead
    // of the generic /pshare/api/ rule below (first match wins).
    urlPattern: /\/pshare\/api\/auth\/spotify\//,
    handler: 'NetworkOnly',
  },
  {
    // Big Buttons song search: one URL per sequence of taps, so caching them
    // would grow without limit for answers that are never asked for again.
    urlPattern: /\/pshare\/api\/search\/keypad/,
    handler: 'NetworkOnly',
  },
  {
    // Every other API read goes to the network first, so data changed a
    // moment ago (a new collection, a renamed album or artist, a play on
    // /log/admin) shows up on the very next request. The cached copy is used
    // only when the request fails outright (offline), so an installed PWA
    // opened without a connection can still show pages it has loaded before.
    // Deliberately no networkTimeoutSeconds: a slow but working connection
    // waits for live data instead of quietly falling back to a stale copy.
    // (StaleWhileRevalidate used to live here and served the previous answer
    // on the first request after every change — #80.)
    urlPattern: /\/pshare\/api\//,
    handler: 'NetworkFirst',
  },
]

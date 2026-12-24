import { runtimeCaching } from './pwaRuntimeCaching.js'

// Returns the rule Workbox would pick for a URL: the first one whose pattern matches.
function ruleFor(url) {
  return runtimeCaching.find((rule) => rule.urlPattern.test(url))
}

describe('PWA runtime caching', () => {
  it('serves API reads network-first with no network timeout (#80)', () => {
    for (const url of [
      'https://patf.com/pshare/api/collections',
      'https://patf.com/pshare/api/album/12',
      'https://patf.com/pshare/api/artist/34',
      'https://patf.com/pshare/api/log/admin?page=1',
      'https://patf.com/pshare/api/auth/me',
    ]) {
      const rule = ruleFor(url)
      expect(rule, url).toBeDefined()
      expect(rule.handler, url).toBe('NetworkFirst')
      expect(rule.options?.networkTimeoutSeconds, url).toBeUndefined()
    }
  })

  it('never caches streams, admin endpoints, Spotify auth or keypad searches', () => {
    for (const url of [
      'https://patf.com/pshare/stream/123',
      'https://patf.com/pshare/api/admin/upload/queue',
      'https://patf.com/pshare/api/auth/spotify/token',
      'https://patf.com/pshare/api/auth/spotify/status',
      'https://patf.com/pshare/api/search/keypad?taps=abc%2Cstu',
    ]) {
      const rule = ruleFor(url)
      expect(rule, url).toBeDefined()
      expect(rule.handler, url).toBe('NetworkOnly')
    }
  })

  it('keeps the NetworkOnly rules ahead of the catch-all API rule', () => {
    expect(runtimeCaching.map((rule) => [String(rule.urlPattern), rule.handler])).toEqual([
      ['/\\/pshare\\/stream\\//', 'NetworkOnly'],
      ['/\\/pshare\\/api\\/admin\\//', 'NetworkOnly'],
      ['/\\/pshare\\/api\\/auth\\/spotify\\//', 'NetworkOnly'],
      ['/\\/pshare\\/api\\/search\\/keypad/', 'NetworkOnly'],
      ['/\\/pshare\\/api\\//', 'NetworkFirst'],
    ])
  })
})

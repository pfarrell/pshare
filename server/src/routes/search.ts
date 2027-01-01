import { Hono } from 'hono'
import type { Context } from 'hono'
import { searchService, RESULT_LIMIT } from '../services/searchService.js'
import { filterQuery } from '../services/searchQuery.js'
import { logService } from '../services/logService.js'
import { extractIpAddress } from '../utils/requestIp.js'
import { resolveProfileTagIds } from '../services/profileFilter.js'
import { requireAuth } from '../middleware/auth.js'
import { isSpotifyConfigured, searchSpotify, SpotifyRateLimitError } from '../services/spotify.js'
import { filterRelevantArtists, spotifyLibraryMatcher, withNullLocalIds, type AnnotatedSpotifyResult } from '../services/spotifyLibraryMatch.js'
import { spotifySearchScorer, withNullScores, type ScoredSpotifyResult } from '../services/spotifySearchScore.js'

const search = new Hono()

const QUOTE_CHARS = new Set(['"', '“', '”'])

// Whole-query quoting only: "query" (or curly-quote variants, since iOS can
// auto-convert straight quotes) switches from fuzzy similarity matching to
// exact substring matching for the entire request.
export function parseQuoted(rawQuery: string): { query: string; exactOnly: boolean } {
  const trimmed = rawQuery.trim()
  if (
    trimmed.length >= 2 &&
    QUOTE_CHARS.has(trimmed[0]) &&
    QUOTE_CHARS.has(trimmed[trimmed.length - 1])
  ) {
    return { query: trimmed.slice(1, -1).trim(), exactOnly: true }
  }
  return { query: trimmed, exactOnly: false }
}

function parseOffset(raw: string | undefined): number {
  const n = parseInt(raw ?? '0', 10)
  return Number.isFinite(n) && n > 0 ? n : 0
}

const TYPE_KEY_MAP: Record<string, 'album' | 'artist' | 'playlist' | 'collection'> = {
  Album: 'album',
  Artist: 'artist',
  Playlist: 'playlist',
  Collection: 'collection',
}

const EMPTY_RESULT_COUNTS = { album: 0, artist: 0, playlist: 0, collection: 0 }

async function buildRankedResults(likeParam: string, filteredQ: string, exactOnly: boolean, offset: number, tagIds: number[] | null) {
  // Fetch one extra row beyond the page size so we can tell whether another
  // page exists without a separate existence-check query.
  const searchRows = await searchService.runUnionSearch(likeParam, filteredQ, exactOnly, RESULT_LIMIT + 1, offset, tagIds)
  const hasMore = searchRows.length > RESULT_LIMIT
  const pageRows = searchRows.slice(0, RESULT_LIMIT)

  // Dedup by (type, id), keeping the first occurrence — since pageRows is already
  // ordered by score DESC and an exact-branch row (score 2.0) always sorts before a
  // fuzzy-branch row for the same entity, this keeps the exact-match row.
  const orderedRefs: { type: string; id: number; score: number }[] = []
  const seen = new Set<string>()
  for (const row of pageRows) {
    const key = `${row.model_type}:${row.id}`
    if (!seen.has(key)) {
      seen.add(key)
      // pg returns the exact branch's numeric literal as a string.
      orderedRefs.push({ type: row.model_type, id: row.id, score: Number(row.similarity_score) })
    }
  }

  const albumIds = orderedRefs.filter((r) => r.type === 'Album').map((r) => r.id)
  const artistIds = orderedRefs.filter((r) => r.type === 'Artist').map((r) => r.id)
  const playlistIds = orderedRefs.filter((r) => r.type === 'Playlist').map((r) => r.id)
  const collectionIds = orderedRefs.filter((r) => r.type === 'Collection').map((r) => r.id)

  const [albums, artists, playlists, collections] = await Promise.all([
    searchService.fetchAlbumsByIds(albumIds),
    searchService.fetchArtistsWithCounts(artistIds),
    searchService.fetchPlaylistsWithCounts(playlistIds),
    searchService.fetchCollectionsByIds(collectionIds),
  ])

  const byType: Record<string, Map<number, any>> = {
    Album: new Map(albums.map((a: any) => [a.id, a])),
    Artist: new Map(artists.map((a: any) => [a.id, a])),
    Playlist: new Map(playlists.map((p: any) => [p.id, p])),
    Collection: new Map(collections.map((c: any) => [c.id, c])),
  }

  const results = orderedRefs
    .map((ref) => {
      const data = byType[ref.type].get(ref.id)
      return data ? { type: TYPE_KEY_MAP[ref.type], data, score: ref.score } : null
    })
    .filter((r): r is { type: 'album' | 'artist' | 'playlist' | 'collection'; data: any; score: number } => r !== null)

  return { results, hasMore }
}

// Shared by GET /search and GET /jukebox/:token/search (see jukeboxPublic.ts)
// — identical logic, the only difference is how the caller is authenticated.
export async function handleSearchRequest(c: Context) {
  const rawQuery = c.req.query('q') ?? ''
  const { query, exactOnly } = parseQuoted(rawQuery)
  const offset = parseOffset(c.req.query('offset'))

  if (exactOnly ? query.length < 1 : query.length < 3) {
    return c.json({ results: [], hasMore: false, resultCounts: EMPTY_RESULT_COUNTS, tracks: [], count: 0, pageSize: RESULT_LIMIT })
  }

  const filteredQ = exactOnly ? '' : filterQuery(query)
  if (!exactOnly && filteredQ.length < 3) {
    return c.json({ results: [], hasMore: false, resultCounts: EMPTY_RESULT_COUNTS, tracks: [], count: 0, pageSize: RESULT_LIMIT })
  }

  const likeParam = `%${query}%`
  // An unrecognized profileId means "no match", never an error — same as
  // /albums/random, /albums/recent and /artists/random; tagIds=[] filters
  // every result type down to nothing.
  const tagIds = await resolveProfileTagIds(c.req.query('profileId'))

  // Tracks are unpaginated and unlimited by design (the full match list is
  // fetched on page 1), and resultCounts reflects the query's total, which
  // doesn't change page to page. Neither is used by the frontend on a
  // loadMore (offset > 0) request, so both the full-track-list fetch and the
  // count query are skipped past page 1 — otherwise every scroll page would
  // redundantly re-run and re-serialize an ever-more-wasteful pair of queries
  // whose results are simply discarded by the caller.
  if (offset > 0) {
    const { results, hasMore } = await buildRankedResults(likeParam, filteredQ, exactOnly, offset, tagIds)
    return c.json({ results, hasMore, resultCounts: EMPTY_RESULT_COUNTS, tracks: [], count: results.length, pageSize: RESULT_LIMIT })
  }

  logService
    .record({
      track_id: null,
      album_id: null,
      artist_id: null,
      action: 'search',
      created_at: new Date(),
      ip_address: extractIpAddress(c),
      query: rawQuery.trim().slice(0, 255),
    })
    .catch((err) => console.error('Failed to log search:', err))

  const [{ results, hasMore }, trackIds, rawCounts] = await Promise.all([
    buildRankedResults(likeParam, filteredQ, exactOnly, offset, tagIds),
    searchService.findTrackIds(likeParam, tagIds),
    searchService.countRankedResults(likeParam, filteredQ, exactOnly, tagIds),
  ])

  const resultCounts = {
    album: rawCounts.Album,
    artist: rawCounts.Artist,
    playlist: rawCounts.Playlist,
    collection: rawCounts.Collection,
  }

  const tracks = await searchService.fetchTracksByIds(trackIds, c)

  return c.json({ results, hasMore, resultCounts, tracks, count: results.length + tracks.length, pageSize: RESULT_LIMIT })
}

search.get('/', handleSearchRequest)

const KEYPAD_MAX_TAPS = 64
const KEYPAD_SONG_LIMIT = 4
const KEYPAD_NAME_LIMIT = 4
const KEYPAD_TAP = /^[a-z0-9]{1,36}$/

// GET /search/keypad?taps=abcdef,ghijkl — names (artists, albums, playlists)
// and songs for Big Buttons letter-range search (#96, #112): each
// comma-separated set is the characters one tap covers. Called on every tap
// from the second, so it writes no logs row. Profile filters never apply; a
// profileId, which an older cached app still sends, is ignored.
search.get('/keypad', requireAuth, async (c) => {
  const taps = (c.req.query('taps') ?? '').split(',')
  if (taps.length < 2 || taps.length > KEYPAD_MAX_TAPS || !taps.every((set) => KEYPAD_TAP.test(set))) {
    return c.json({ error: `taps must be 2 to ${KEYPAD_MAX_TAPS} comma-separated sets of a-z0-9` }, 400)
  }

  const userId: number = c.get('user' as never)['id']
  const [names, ids] = await Promise.all([
    searchService.findKeypadNames(taps, userId, KEYPAD_NAME_LIMIT),
    searchService.findKeypadTrackIds(taps, userId, KEYPAD_SONG_LIMIT),
  ])
  // fetchTracksByIds answers in database order, so restore the ranking.
  const byId = new Map((await searchService.fetchTracksByIds(ids, c)).map((t) => [t.id, t]))
  return c.json({ names, tracks: ids.map((id) => byId.get(id)).filter(Boolean) })
})

// GET /search/spotify?q= — Spotify catalog matches for the "Spotify" section
// below local results. Uses the raw query (quotes stripped), not the
// stop-word-filtered one, since Spotify does its own matching. Unconfigured
// is a normal 200 with empty lists so the frontend can just hide the section.
// Every item carries `localId` (matching library row, or null) so the
// frontend can hide what the library already owns, and `score` (the library
// search's ranking score, or null when the name doesn't match — see
// spotifySearchScore.ts) so it can mix them into library results; artists
// unrelated to the query are dropped. A failed library lookup degrades to
// localId: null, a failed scoring query to score: null.
search.get('/spotify', async (c) => {
  const { query, exactOnly } = parseQuoted(c.req.query('q') ?? '')
  if (!query) return c.json({ error: 'Missing q' }, 400)
  if (!isSpotifyConfigured()) return c.json({ configured: false, tracks: [], albums: [], artists: [] })

  try {
    const raw = await searchSpotify(query)
    const relevant = { ...raw, artists: filterRelevantArtists(raw.artists, query) }
    let annotated: AnnotatedSpotifyResult
    try {
      annotated = await spotifyLibraryMatcher.annotate(relevant)
    } catch (err) {
      console.error('Spotify library match failed:', err)
      annotated = withNullLocalIds(relevant)
    }
    let scored: ScoredSpotifyResult
    try {
      scored = await spotifySearchScorer.score(annotated, query, exactOnly)
    } catch (err) {
      console.error('Spotify search scoring failed:', err)
      scored = withNullScores(annotated)
    }
    const { tracks, albums, artists } = scored
    return c.json({ configured: true, tracks, albums, artists })
  } catch (err) {
    if (err instanceof SpotifyRateLimitError) {
      if (err.retryAfter !== null) c.header('Retry-After', String(err.retryAfter))
      return c.json({ error: 'Spotify rate limit exceeded', retryAfter: err.retryAfter }, 429)
    }
    console.error('Spotify search failed:', err)
    return c.json({ error: 'Spotify search failed' }, 502)
  }
})

export default search

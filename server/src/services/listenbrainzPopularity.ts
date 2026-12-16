// server/src/services/listenbrainzPopularity.ts
// ListenBrainz per-artist top recordings (listen counts) and the matching of
// those recordings onto library tracks (#84). The HTTP client is one-at-a-time
// and backs off on 429 / exhausted rate-limit headers.
import { sql } from 'kysely'
import { db } from '../db/database.js'
import { normalizeTitle } from './trackPopularity.js'

const LB_API = 'https://api.listenbrainz.org'
const USER_AGENT = 'pshare-popularity-backfill/1.0'
const MAX_RETRIES = 5
const DEFAULT_BACKOFF_MS = 10_000

export interface LBRecording {
  recording_mbid: string
  recording_name: string
  total_listen_count: number
}

export interface FetchDeps {
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

// How long to wait before the next request, from ListenBrainz's headers.
// Retry-After wins; otherwise x-ratelimit-reset-in (seconds) when the window is exhausted.
export function waitMsFromHeaders(headers: Headers, exhaustedOnly: boolean): number {
  const retryAfter = Number(headers.get('retry-after'))
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.ceil(retryAfter * 1000)
  const resetIn = Number(headers.get('x-ratelimit-reset-in'))
  const remaining = headers.get('x-ratelimit-remaining')
  const exhausted = remaining !== null && Number(remaining) <= 0
  if (Number.isFinite(resetIn) && resetIn >= 0 && (exhausted || !exhaustedOnly)) return Math.ceil(resetIn * 1000) + 250
  return 0
}

let nextAllowedAt = 0

// Returns the artist's recordings by listen count (descending as ListenBrainz
// gives them), or [] when ListenBrainz has none (404/204). Throws on other errors.
export async function fetchTopRecordings(artistMbid: string, deps: FetchDeps = {}): Promise<LBRecording[]> {
  const fetchImpl = deps.fetchImpl ?? fetch
  const sleep = deps.sleep ?? realSleep
  const url = `${LB_API}/1/popularity/top-recordings-for-artist/${encodeURIComponent(artistMbid)}`

  for (let attempt = 0; ; attempt++) {
    const wait = nextAllowedAt - Date.now()
    if (wait > 0) await sleep(wait)
    const res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } })
    // If the window is used up, hold the next request until it resets.
    const hold = waitMsFromHeaders(res.headers, true)
    nextAllowedAt = Date.now() + hold

    if (res.status === 429) {
      if (attempt >= MAX_RETRIES) throw new Error('ListenBrainz rate limit: gave up after retries')
      const ms = waitMsFromHeaders(res.headers, false) || DEFAULT_BACKOFF_MS
      nextAllowedAt = Date.now() + ms
      continue
    }
    if (res.status === 404 || res.status === 204) return []
    if (!res.ok) throw new Error(`ListenBrainz error: ${res.status}`)
    const data: unknown = await res.json()
    if (!Array.isArray(data)) return []
    return data.filter(
      (r: any): r is LBRecording =>
        r && typeof r.recording_mbid === 'string' && typeof r.recording_name === 'string' && Number.isFinite(r.total_listen_count),
    )
  }
}

export interface LibraryTrack {
  id: number
  title: string | null
  recording_mbid: string | null
}

export interface TrackMatch {
  trackId: number
  listenCount: number
  by: 'mbid' | 'title'
}

// Recording MBID first; then exact normalized title for tracks the MBID pass
// didn't match. Recordings arrive best-first, so for a title shared by several
// recordings the highest count wins.
export function matchRecordings(recordings: LBRecording[], tracks: LibraryTrack[]): TrackMatch[] {
  const byMbid = new Map<string, number>()
  const byTitle = new Map<string, number>()
  for (const r of recordings) {
    const mbid = r.recording_mbid.toLowerCase()
    if (!byMbid.has(mbid)) byMbid.set(mbid, r.total_listen_count)
    const t = normalizeTitle(r.recording_name)
    if (t && !byTitle.has(t)) byTitle.set(t, r.total_listen_count)
  }
  const matches: TrackMatch[] = []
  for (const t of tracks) {
    const mbidCount = t.recording_mbid ? byMbid.get(t.recording_mbid.toLowerCase()) : undefined
    if (mbidCount !== undefined) {
      matches.push({ trackId: t.id, listenCount: mbidCount, by: 'mbid' })
      continue
    }
    const title = normalizeTitle(t.title ?? '')
    const titleCount = title ? byTitle.get(title) : undefined
    if (titleCount !== undefined) matches.push({ trackId: t.id, listenCount: titleCount, by: 'title' })
  }
  return matches
}

// The artist's approved tracks: ones credited to them, or on their albums with no track artist.
export async function libraryTracksForArtist(artistId: number): Promise<LibraryTrack[]> {
  const rows = await sql<LibraryTrack>`
    SELECT t.id, t.title, mf.musicbrainz_recording_id AS recording_mbid
    FROM tracks t
    INNER JOIN albums al ON al.id = t.album_id
    LEFT JOIN media_files mf ON mf.id = t.media_file_id
    WHERE t.approved = true AND COALESCE(t.artist_id, al.artist_id) = ${artistId}
  `.execute(db)
  return rows.rows
}

// Stores counts without touching an admin's `manual` flag.
export async function saveListenCounts(matches: TrackMatch[], fetchedAt = new Date()): Promise<void> {
  for (const m of matches) {
    await db
      .insertInto('track_popularity')
      .values({ track_id: m.trackId, manual: null, listenbrainz_listen_count: m.listenCount, listenbrainz_fetched_at: fetchedAt })
      .onConflict((oc) =>
        oc.column('track_id').doUpdateSet({
          listenbrainz_listen_count: m.listenCount,
          listenbrainz_fetched_at: fetchedAt,
        }),
      )
      .execute()
  }
}

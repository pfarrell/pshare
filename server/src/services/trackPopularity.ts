// server/src/services/trackPopularity.ts
// The one place that decides which of an artist's tracks are "popular" (#84).
// Used by GET /artist/:id/tracks/top and by the artist page's "has popular
// tracks" flag, so the two can never disagree.
import { sql } from 'kysely'
import { db } from '../db/database.js'
import { artistIdsWithAliases } from './artistAliases.js'

// A track with no admin flag is popular when its ListenBrainz listen count is
// at least this fraction of the highest count among the artist's matched tracks.
export const POPULAR_LISTEN_FRACTION = 0.25

export function isPopular(
  manual: boolean | null,
  listenCount: number | null,
  maxListenCount: number,
): boolean {
  if (manual !== null && manual !== undefined) return manual
  if (listenCount === null || listenCount === undefined || maxListenCount <= 0) return false
  return listenCount >= POPULAR_LISTEN_FRACTION * maxListenCount
}

export interface PopularTrackRow {
  id: number
  title: string | null
  track_number: string | null
  duration_sec: number | null
  album_id: number
  album_title: string | null
  album_image_path: string | null
  album_release_year: number | null
  album_is_compilation: boolean | null
  artist_id: number
  artist_name: string
  track_artist_id: number | null
  track_artist_name: string | null
  media_file_id: number | null
  recording_mbid: string | null
  manual: boolean | null
  listen_count: number | null
}

// Same recording = same MusicBrainz recording, else same media file, else same
// normalized title. (A track with none of those is only ever its own copy.)
export function recordingKey(r: Pick<PopularTrackRow, 'id' | 'title' | 'media_file_id' | 'recording_mbid'>): string {
  if (r.recording_mbid) return `mbid:${r.recording_mbid}`
  if (r.media_file_id) return `file:${r.media_file_id}`
  const t = normalizeTitle(r.title ?? '')
  return t ? `title:${t}` : `track:${r.id}`
}

// Lowercase, accent-folded, punctuation-free, single-spaced. Apostrophes are
// dropped (not spaced) so "Don't" and "Dont" agree.
export function normalizeTitle(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

// Pure part of the rule: given every approved track in the artist's catalog
// (with whatever popularity row it has), return the popular ones in play
// order: admin-flagged first, then by listen count descending (ties by track
// id); duplicates of one recording collapse to the copy on a non-compilation
// album, then the lowest track id.
export function selectPopularTracks(rows: PopularTrackRow[]): PopularTrackRow[] {
  const counts = rows.map((r) => r.listen_count).filter((n): n is number => n !== null)
  const max = counts.length ? Math.max(...counts) : 0
  const popular = rows.filter((r) => isPopular(r.manual, r.listen_count, max))

  const best = new Map<string, PopularTrackRow>()
  for (const r of popular) {
    const key = recordingKey(r)
    const cur = best.get(key)
    if (!cur || preferCopy(r, cur)) best.set(key, r)
  }
  // If any copy of a recording was admin-flagged, the survivor counts as flagged
  // and keeps the best listen count seen for that recording.
  const flagged = new Set<string>()
  const bestCount = new Map<string, number>()
  for (const r of popular) {
    const key = recordingKey(r)
    if (r.manual === true) flagged.add(key)
    if (r.listen_count !== null) bestCount.set(key, Math.max(bestCount.get(key) ?? 0, r.listen_count))
  }
  return [...best.entries()]
    .map(([key, r]) => ({ key, r }))
    .sort((a, b) => {
      const fa = flagged.has(a.key) ? 0 : 1
      const fb = flagged.has(b.key) ? 0 : 1
      if (fa !== fb) return fa - fb
      const ca = bestCount.get(a.key) ?? -1
      const cb = bestCount.get(b.key) ?? -1
      if (ca !== cb) return cb - ca
      return a.r.id - b.r.id
    })
    .map((x) => x.r)
}

// True when copy `a` should be kept over copy `b` of the same recording.
function preferCopy(a: PopularTrackRow, b: PopularTrackRow): boolean {
  const ca = a.album_is_compilation ? 1 : 0
  const cb = b.album_is_compilation ? 1 : 0
  if (ca !== cb) return ca < cb
  return a.id < b.id
}

export async function popularTracksForArtist(artistId: number): Promise<PopularTrackRow[]> {
  const ids = await artistIdsWithAliases(artistId)
  // Same catalog as POST /artist/:id/tracks/random: the artist's own albums
  // (and their aliases') plus ones they're a 'collaborator' on.
  const rows = await sql<PopularTrackRow>`
    SELECT t.id, t.title, t.track_number, t.duration_sec, t.media_file_id,
           al.id AS album_id, al.title AS album_title, al.image_path AS album_image_path,
           al.release_year AS album_release_year, al.is_compilation AS album_is_compilation,
           ar.id AS artist_id, ar.name AS artist_name,
           track_ar.id AS track_artist_id, track_ar.name AS track_artist_name,
           mf.musicbrainz_recording_id AS recording_mbid,
           tp.manual, tp.listenbrainz_listen_count AS listen_count
    FROM albums al
    INNER JOIN artists ar ON ar.id = al.artist_id
    INNER JOIN tracks t ON t.album_id = al.id AND t.approved = true
    INNER JOIN track_popularity tp ON tp.track_id = t.id
    LEFT JOIN artists track_ar ON track_ar.id = t.artist_id
    LEFT JOIN media_files mf ON mf.id = t.media_file_id
    WHERE al.id IN (
            SELECT id FROM albums WHERE artist_id IN (${sql.join(ids)})
            UNION
            SELECT album_id FROM artist_albums WHERE artist_id IN (${sql.join(ids)}) AND role = 'collaborator'
          )
      -- Counts were fetched under each credited artist's own MBID, so only tracks credited to
      -- this artist (or an alias) count; a collaborator album's other-artist tracks must not
      -- raise this artist's max.
      AND COALESCE(t.artist_id, al.artist_id) IN (${sql.join(ids)})
  `.execute(db)
  return selectPopularTracks(rows.rows)
}

// Never throws: this feeds the artist page, which must still load if the popularity
// lookup fails (e.g. a backend deployed before migration 070 ran).
export async function hasPopularTracks(
  artistId: number,
  load: (id: number) => Promise<unknown[]> = popularTracksForArtist,
): Promise<boolean> {
  try {
    return (await load(artistId)).length > 0
  } catch (err) {
    console.warn(`hasPopularTracks failed for artist ${artistId}: ${(err as Error).message}`)
    return false
  }
}

// Admin track search + bulk edit (#82). Everything here changes only `tracks`
// columns (plus, for a MusicBrainz artist with no library match, one new
// `artists` row); `albums.artist_id` is never touched, so a compilation stays
// under Various Artists while its tracks get their real artists.
import { sql, type Kysely, type Transaction } from 'kysely'
import { db } from '../db/database.js'
import type { Database } from '../db/database.js'
import { getTrackWithArtistForRecording } from './musicbrainzLocal.js'
import { normalizeForMatch } from './spotifyLibraryMatch.js'
import { VARIOUS_ARTISTS_PATTERN } from '../utils/variousArtists.js'

export const MAX_BULK_TRACKS = 500

type Exec = Kysely<Database> | Transaction<Database>

export interface TrackFilters {
  q?: string
  missingTitle?: boolean
  missingArtist?: boolean
  various?: boolean
  hasMbid?: boolean // undefined = any
  page?: number
  limit?: number
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (ch) => `\\${ch}`)

// ---- list ----

export async function listAdminTracks(filters: TrackFilters, exec: Exec = db) {
  const page = Math.max(1, Math.floor(filters.page ?? 1))
  const limit = Math.min(200, Math.max(1, Math.floor(filters.limit ?? 50)))

  let q = exec
    .selectFrom('tracks')
    .leftJoin('artists', 'artists.id', 'tracks.artist_id')
    .leftJoin('albums', 'albums.id', 'tracks.album_id')
    .leftJoin('media_files', 'media_files.id', 'tracks.media_file_id')

  const term = filters.q?.trim()
  if (term) {
    const pattern = `%${escapeLike(term)}%`
    q = q.where((eb) => eb.or([
      eb('tracks.title', 'ilike', pattern),
      eb('artists.name', 'ilike', pattern),
      eb('albums.title', 'ilike', pattern),
    ]))
  }
  if (filters.missingTitle) {
    q = q.where(sql<boolean>`(tracks.title IS NULL OR btrim(tracks.title) = '')`)
  }
  if (filters.missingArtist) {
    // null artist_id, an artist_id pointing at no row (no FK), or a blank name
    q = q.where(sql<boolean>`(artists.id IS NULL OR COALESCE(btrim(artists.name), '') = '')`)
  }
  if (filters.various) {
    q = q.where(sql<boolean>`artists.name ~* ${VARIOUS_ARTISTS_PATTERN}`)
  }
  if (filters.hasMbid === true) {
    q = q.where(sql<boolean>`COALESCE(btrim(media_files.musicbrainz_recording_id), '') <> ''`)
  } else if (filters.hasMbid === false) {
    q = q.where(sql<boolean>`COALESCE(btrim(media_files.musicbrainz_recording_id), '') = ''`)
  }

  const totalRow = await q.select(sql<string>`count(*)`.as('n')).executeTakeFirstOrThrow()
  const total = Number(totalRow.n)

  const rows = await q
    .select([
      'tracks.id', 'tracks.title', 'tracks.track_number',
      'tracks.artist_id', 'artists.name as artist_name',
      'tracks.album_id', 'albums.title as album_title',
      sql<boolean>`COALESCE(btrim(media_files.musicbrainz_recording_id), '') <> ''`.as('has_mbid'),
    ])
    .orderBy('tracks.id', 'desc')
    .limit(limit)
    .offset((page - 1) * limit)
    .execute()

  return {
    tracks: rows,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  }
}

// ---- MusicBrainz preview ----

export type RecordingLookup = typeof getTrackWithArtistForRecording

export interface PreviewItem {
  trackId: number
  current: { title: string | null; trackNumber: string | null; artist: { id: number; name: string } | null }
  proposed: {
    title: string
    trackNumber: number | null
    artist: { name: string; mbid: string; libraryArtistId: number | null } | null
  }
}
export interface SkippedItem { trackId: number; reason: string }

export const SKIP_NOT_FOUND = 'Track not found'
export const SKIP_NO_MBID = 'No MusicBrainz recording ID'
export const SKIP_NOT_IN_MIRROR = 'Not found in the local MusicBrainz mirror'

export async function previewMusicbrainzRefresh(
  trackIds: number[],
  lookup: RecordingLookup = getTrackWithArtistForRecording,
  exec: Exec = db,
): Promise<{ items: PreviewItem[]; skipped: SkippedItem[] }> {
  const rows = await exec
    .selectFrom('tracks')
    .leftJoin('media_files', 'media_files.id', 'tracks.media_file_id')
    .leftJoin('albums', 'albums.id', 'tracks.album_id')
    .leftJoin('artists', 'artists.id', 'tracks.artist_id')
    .select([
      'tracks.id', 'tracks.title', 'tracks.track_number', 'tracks.artist_id',
      'artists.name as artist_name',
      'media_files.musicbrainz_recording_id as recording_mbid',
      'albums.musicbrainz_id as album_mbid',
    ])
    .where('tracks.id', 'in', trackIds.length ? trackIds : [-1])
    .execute()
  const byId = new Map(rows.map((r) => [r.id, r]))

  const items: PreviewItem[] = []
  const skipped: SkippedItem[] = []
  for (const trackId of trackIds) {
    const row = byId.get(trackId)
    if (!row) { skipped.push({ trackId, reason: SKIP_NOT_FOUND }); continue }
    const mbid = row.recording_mbid?.trim()
    if (!mbid) { skipped.push({ trackId, reason: SKIP_NO_MBID }); continue }

    const found = await lookup(mbid, row.album_mbid ?? undefined)
    if (!found) { skipped.push({ trackId, reason: SKIP_NOT_IN_MIRROR }); continue }

    const libraryArtistId = found.artist ? await findLibraryArtist(exec, found.artist) : null
    items.push({
      trackId,
      current: {
        title: row.title,
        trackNumber: row.track_number,
        artist: row.artist_id != null && row.artist_name != null ? { id: row.artist_id, name: row.artist_name } : null,
      },
      proposed: {
        title: found.title,
        trackNumber: found.trackNumber,
        artist: found.artist ? { name: found.artist.name, mbid: found.artist.gid, libraryArtistId } : null,
      },
    })
  }
  return { items, skipped }
}

// ---- artist resolution ----

// musicbrainz_id first, then an exact normalized-name match (lowest id when
// several). Aliases are returned as-is, never rewritten to their main.
export async function findLibraryArtist(exec: Exec, artist: { name: string; gid?: string; mbid?: string }): Promise<number | null> {
  const gid = artist.gid ?? artist.mbid
  if (gid) {
    const byMbid = await exec.selectFrom('artists').select('id').where('musicbrainz_id', '=', gid).orderBy('id').limit(1).executeTakeFirst()
    if (byMbid) return byMbid.id
  }
  const key = normalizeForMatch(artist.name)
  if (!key) return null
  const byName = await exec
    .selectFrom('artists')
    .select('id')
    .where(sql<boolean>`btrim(regexp_replace(lower(name), '[^[:alnum:]]+', ' ', 'g')) = ${key}`)
    .orderBy('id')
    .limit(1)
    .executeTakeFirst()
  return byName?.id ?? null
}

// ---- apply ----

export interface ApplyItem {
  trackId: number
  title?: string
  trackNumber?: number | null
  artist?: { name: string; mbid?: string | null }
}

export interface ApplyResult {
  updated: { trackId: number; fields: string[] }[]
  unchanged: number[]
  notFound: number[]
  createdArtists: { id: number; name: string }[]
}

export async function applyMusicbrainzRefresh(items: ApplyItem[]): Promise<ApplyResult> {
  return db.transaction().execute(async (trx) => {
    const result: ApplyResult = { updated: [], unchanged: [], notFound: [], createdArtists: [] }
    // one resolution per distinct artist within the batch
    const artistCache = new Map<string, number>()
    // artists has no unique key on name/mbid: serialize concurrent applies so
    // two of them can't both create the same new artist.
    await sql`SELECT pg_advisory_xact_lock(8200082)`.execute(trx)

    const resolveArtist = async (a: { name: string; mbid?: string | null }): Promise<number> => {
      const cacheKey = a.mbid ? `mbid:${a.mbid}` : `name:${normalizeForMatch(a.name)}`
      const cached = artistCache.get(cacheKey)
      if (cached !== undefined) return cached
      let id = await findLibraryArtist(trx, { name: a.name, gid: a.mbid ?? undefined })
      if (id === null) {
        const created = await trx
          .insertInto('artists')
          .values({
            name: a.name.trim(),
            musicbrainz_id: a.mbid || null,
            mbid_confidence: a.mbid ? 1.0 : null,
            mbid_status: a.mbid ? 'manual' : null,
          })
          .returning(['id', 'name'])
          .executeTakeFirstOrThrow()
        result.createdArtists.push(created)
        id = created.id
      }
      artistCache.set(cacheKey, id)
      return id
    }

    for (const item of items) {
      const current = await trx
        .selectFrom('tracks')
        .select(['id', 'title', 'track_number', 'artist_id'])
        .where('id', '=', item.trackId)
        .executeTakeFirst()
      if (!current) { result.notFound.push(item.trackId); continue }

      const set: { title?: string; track_number?: string; artist_id?: number } = {}
      if (item.title !== undefined && item.title !== current.title) set.title = item.title
      // numeric compare: stored "01" or "1/12" must not count as a change from 1
      if (item.trackNumber != null && parseInt(current.track_number ?? '', 10) !== item.trackNumber) {
        set.track_number = String(item.trackNumber)
      }
      if (item.artist) {
        const artistId = await resolveArtist(item.artist)
        if (artistId !== current.artist_id) set.artist_id = artistId
      }

      const fields = Object.keys(set)
      if (fields.length === 0) { result.unchanged.push(item.trackId); continue }
      await trx.updateTable('tracks').set({ ...set, updated_at: new Date() }).where('id', '=', item.trackId).execute()
      result.updated.push({ trackId: item.trackId, fields: fields.map((f) => (f === 'track_number' ? 'trackNumber' : f === 'artist_id' ? 'artist' : f)) })
    }
    return result
  })
}

// ---- bulk update ----

export async function bulkSetTrackField(
  trackIds: number[],
  change: { artistId: number } | { albumId: number },
): Promise<{ updated: number }> {
  return db.transaction().execute(async (trx) => {
    const set = 'artistId' in change ? { artist_id: change.artistId } : { album_id: change.albumId }
    const res = await trx
      .updateTable('tracks')
      .set({ ...set, updated_at: new Date() })
      .where('id', 'in', trackIds)
      .executeTakeFirst()
    return { updated: Number(res.numUpdatedRows) }
  })
}

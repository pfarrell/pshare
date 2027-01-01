import { Hono } from 'hono'
import type { Variables } from '../types.js'
import { getAlbumSummary, withDeadline } from '../services/wikipedia.js'
import { streamBase } from '../db/streamUrl.js'
import { albumsService } from '../services/albumsService.js'
import { resolveProfileTagIds } from '../services/profileFilter.js'
import { countsService } from '../services/countsService.js'
import { notesService } from '../services/notesService.js'
import { getRecallItem, decryptRecallToken, stripBacklink } from '../services/recallService.js'
import { requireAuth } from '../middleware/auth.js'
import { createNotesRoutes } from './notesRoutes.js'

const albums = new Hono<{ Variables: Variables }>()

export async function fetchRandomAlbums(size: number, tagIds: number[] | null) {
  const rows = tagIds
    ? await albumsService.randomByTagIds(tagIds, size)
    : await albumsService.randomAll(size)

  const albumIds = rows.rows.map((row: any) => row.id)
  const trackCounts = await countsService.trackCountsByAlbumIds(albumIds)

  return rows.rows.map((row: any) => ({
    id: row.id,
    title: row.title,
    image_path: row.image_path,
    artist: { id: row.artist_id, name: row.artist_name },
    has_collaborators: row.has_collaborators,
    track_count: trackCounts.get(row.id) ?? 0,
  }))
}

// GET /albums/random?size=N&profileId=N — gated, same reasoning as
// artists.ts's /random: powers the logged-in Home feed. An unrecognized or
// non-numeric profileId means "no match", never an error.
albums.get('/random', requireAuth, async (c) => {
  const size = Math.min(parseInt(c.req.query('size') ?? '10'), 200)
  const tagIds = await resolveProfileTagIds(c.req.query('profileId'))

  return c.json(await fetchRandomAlbums(size, tagIds))
})

// GET /albums/recent?size=N&offset=N&profileId=N — gated, powers Jukebox Mode's
// Quick Hit panel and the Recent page (recently-played albums, most recent
// first). See
// docs/superpowers/specs/2026-09-20-jukebox-mode-design.md. An unrecognized or
// non-numeric profileId means "no match", never an error.
albums.get('/recent', requireAuth, async (c) => {
  const size = Math.min(parseInt(c.req.query('size') ?? '10'), 200)
  const offset = Math.max(parseInt(c.req.query('offset') ?? '0') || 0, 0)
  const tagIds = await resolveProfileTagIds(c.req.query('profileId'))

  const rows = await albumsService.recentlyPlayed(size, tagIds, offset)
  const albumIds = rows.rows.map((row: any) => row.id)
  const trackCounts = await countsService.trackCountsByAlbumIds(albumIds)

  return c.json(rows.rows.map((row: any) => ({
    id: row.id,
    title: row.title,
    image_path: row.image_path,
    artist: { id: row.artist_id, name: row.artist_name },
    has_collaborators: row.has_collaborators,
    track_count: trackCounts.get(row.id) ?? 0,
    last_played: row.last_played,
  })))
})

// GET /albums/newest?size=N&offset=N&profileId=N — gated, powers the Recent
// page: albums by their newest approved track, newest first.
albums.get('/newest', requireAuth, async (c) => {
  const size = Math.min(Math.max(parseInt(c.req.query('size') ?? '60') || 60, 1), 200)
  const offset = Math.max(parseInt(c.req.query('offset') ?? '0') || 0, 0)
  const tagIds = await resolveProfileTagIds(c.req.query('profileId'))

  const rows = await albumsService.newestAdded(size, offset, tagIds)
  const albumIds = rows.rows.map((row: any) => row.id)
  const trackCounts = await countsService.trackCountsByAlbumIds(albumIds)

  return c.json(rows.rows.map((row: any) => ({
    id: row.id,
    title: row.title,
    image_path: row.image_path,
    artist: { id: row.artist_id, name: row.artist_name },
    has_collaborators: row.has_collaborators,
    track_count: trackCounts.get(row.id) ?? 0,
    added_order: row.added_order,
  })))
})

// GET /album/:id/summary
// The page's second chance at a Wikipedia summary: GET /album/:id only waits
// SUMMARY_DEADLINE_MS for it, so a slow Wikipedia leaves that response without
// one and the frontend asks here. No deadline; the fetch timeout bounds it.
albums.get('/:id/summary', async (c) => {
  const id = parseInt(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'Not found' }, 404)
  const album = await albumsService.findAlbumById(id)
  if (!album) return c.json({ error: 'Not found' }, 404)
  const artist = await albumsService.findArtistById(album.artist_id)
  if (!artist) return c.json({ error: 'Artist not found' }, 404)
  const summary = await getAlbumSummary(artist.name, album.title, artist.wikipedia, album.wikipedia)
  return c.json({ summary })
})

// GET /album/:id
albums.get('/:id', async (c) => {
  const id = parseInt(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'Not found' }, 404)

  const album = await albumsService.findAlbumById(id)

  if (!album) return c.json({ error: 'Not found' }, 404)

  const artist = await albumsService.findArtistById(album.artist_id)

  if (!artist) return c.json({ error: 'Artist not found' }, 404)

  // Started now so the Wikipedia round trip overlaps the queries below. Callers
  // that never show it (the jukebox) send ?summary=0 to skip it outright.
  const summaryPromise = c.req.query('summary') === '0'
    ? Promise.resolve(null)
    : withDeadline(getAlbumSummary(artist.name, album.title, artist.wikipedia, album.wikipedia))

  // Fetch tracks with their artist info (track-level artist override)
  const trackRows = await albumsService.findTracksByAlbumId(id)

  trackRows.sort((a, b) => (parseInt(a.track_number ?? '0') || 0) - (parseInt(b.track_number ?? '0') || 0))

  const tracks = trackRows.map((t) => ({
    id: t.id,
    title: t.title,
    track_number: t.track_number,
    duration: t.duration_sec,
    album: { id: album.id, title: album.title, release_year: album.release_year, artist: { id: artist.id, name: artist.name } },
    artist: { id: t.artist_id ?? artist.id, name: t.artist_name ?? artist.name },
    image_path: album.image_path,
    url: `${streamBase(c)}/stream/${t.id}`,
    download_url: `${streamBase(c)}/download/${t.id}`,
  }))

  const secondaryArtistRows = await albumsService.findSecondaryArtistsByAlbumId(id)

  const secondary_artists = secondaryArtistRows.map(r => ({ id: r.id, name: r.name, role: r.role }))

  const collections = await albumsService.findCollectionsByAlbumId(id)

  // For various-artists albums, list every distinct artist credited on a
  // track (deduplicated, first-occurrence/track order) so the frontend can
  // show them in place of a single owning artist.
  // The "Various Artists" placeholder itself (id 161, see docs/architecture.md)
  // must never appear in this list: a track with a null artist_id falls back
  // to the album's own artist above, which for a compilation IS the
  // placeholder — surfacing it here would leak the placeholder's identity
  // into a display specifically designed to decouple from it.
  const VARIOUS_ARTISTS_ID = 161
  const compilation_artists: { id: number; name: string }[] = []
  if (album.is_compilation) {
    const seen = new Set<number>()
    for (const t of tracks) {
      if (t.artist.id === VARIOUS_ARTISTS_ID) continue
      if (!seen.has(t.artist.id)) {
        seen.add(t.artist.id)
        compilation_artists.push(t.artist)
      }
    }
  }

  const summary = await summaryPromise

  // Notes are personal Recall-linked journal content and must stay
  // account-only even though this album page is now public — anonymous
  // requests get no notes at all, and (just as important) never trigger
  // the Recall API calls below, which run on other users' decrypted OAuth
  // tokens. Mirrors the equivalent guard on GET /track/:id/notes.
  const requestingUser = c.get('user')
  const noteRows = requestingUser ? await notesService.listNotesByTarget('album', id) : []
  const authorTokens = new Map<number, string>()
  for (const row of noteRows) {
    if (!authorTokens.has(row.author_id)) {
      const conn = await notesService.getConnection(row.author_id)
      if (conn) {
        try {
          authorTokens.set(row.author_id, decryptRecallToken(conn.recall_token))
        } catch {
          // leave unset — this author's notes fall through to error: true below
        }
      }
    }
  }
  const notes = await Promise.all(noteRows.map(async (row) => {
    const base = { id: row.id, author: { id: row.author_id, username: row.author_username }, created_at: row.created_at }
    const token = authorTokens.get(row.author_id)
    if (!token) return { ...base, error: true as const }
    try {
      const item = await getRecallItem(token, row.recall_item_id)
      if (!item) return { ...base, error: true as const }
      return {
        ...base,
        recall_item_id: row.recall_item_id,
        title: item.title,
        content: stripBacklink(item.contentText ?? ''),
      }
    } catch {
      return { ...base, error: true as const }
    }
  }))

  return c.json({ album, artist, secondary_artists, compilation_artists, tracks, collections, notes, summary: summary ?? {} })
})

// GET /album/:id/adjacent?collection_id=N — previous/next album for prev/next
// navigation. Within collection_id's ordering when given and the album is
// actually a member of it; otherwise falls back to the artist's discography
// ordering (same as the Artist page's album grid).
albums.get('/:id/adjacent', async (c) => {
  const id = parseInt(c.req.param('id'))
  const collectionIdParam = c.req.query('collection_id')
  const collectionId = collectionIdParam ? parseInt(collectionIdParam) : null

  const album = await albumsService.findAlbumById(id)
  if (!album) return c.json({ error: 'Not found' }, 404)

  const adjacent = (collectionId ? await albumsService.findAdjacentInCollection(id, collectionId) : undefined)
    ?? await albumsService.findAdjacentInArtist(id, album.artist_id)

  const [prev, next] = await Promise.all([
    adjacent.prev_id ? albumsService.findAlbumStub(adjacent.prev_id) : undefined,
    adjacent.next_id ? albumsService.findAlbumStub(adjacent.next_id) : undefined,
  ])

  return c.json({ prev: prev ?? null, next: next ?? null })
})



albums.route('/', createNotesRoutes({
  kind: 'album',
  loadEntityTitle: async (id) => {
    const album = await albumsService.findAlbumById(id)
    if (!album) return null
    const artist = await albumsService.findArtistById(album.artist_id)
    return `${album.title} — ${artist?.name ?? 'Unknown Artist'}`
  },
}))

export default albums

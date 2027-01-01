import { Hono } from 'hono'
import type { Context } from 'hono'
import { db } from '../db/database.js'
import { getArtistSummary, withDeadline } from '../services/wikipedia.js'
import { streamBase } from '../db/streamUrl.js'
import { sql } from 'kysely'
import { countsService } from '../services/countsService.js'
import { resolveProfileTagIds } from '../services/profileFilter.js'
import { requireAuth } from '../middleware/auth.js'
import type { Variables } from '../types.js'
import { aliasesOf, aliasOf, artistIdsWithAliases } from '../services/artistAliases.js'
import { popularTracksForArtist, hasPopularTracks } from '../services/trackPopularity.js'

// Minimum similarity score to include in similar_artists response (0–1 scale).
// Adjust this constant to tune how many similar artists appear on artist pages.
const SIMILAR_ARTIST_MIN_SIMILARITY = 0.8

const artists = new Hono<{ Variables: Variables }>()

// Fetches an artist's own discography exactly as their own artist page would:
// albums they own outright plus albums where they're credited as a
// 'collaborator' (treated as a full release, not an "appears on" credit),
// with any "_Singles" album split out into a flat singles list. Shared
// between the requested artist and each group they're a member_of, so a
// member's page can show a group's discography as its own section.
//
// The artist's album ids are built first (own albums UNION collaborator
// credits) rather than written as `artist_id = X OR EXISTS (...)` with a join
// to tracks: that OR kept Postgres from starting at this artist's albums, and
// on prod it walked all ~143k tracks to find 2 albums (~340ms per page).
//
// `ids` is the artist plus, for a main artist, all of its aliases: the whole
// career shows on the main page. Member groups pass just [group.id].
async function fetchArtistDiscography(c: any, ids: number[], name: string, imagePath: string | null) {
  const id = ids[0]
  const albumRows = await sql<{
    id: number
    title: string
    release_year: string | null
    image_path: string | null
    primary_artist_id: number
    primary_artist_name: string
    has_collaborators: boolean
    added_order: number | null
  }>`
    SELECT albums.id, albums.title, albums.release_year, albums.image_path,
           pa.id AS primary_artist_id, pa.name AS primary_artist_name,
           EXISTS (
             SELECT 1 FROM artist_albums caa WHERE caa.album_id = albums.id AND caa.role = 'collaborator'
           ) AS has_collaborators,
           -- "Recently added" sort key: newest approved track (created_at is unpopulated).
           (SELECT MAX(t.id) FROM tracks t WHERE t.album_id = albums.id AND t.approved = true) AS added_order,
           (albums.release_year IS NOT NULL AND albums.release_year != '' AND albums.release_year != '0') AS has_release_year,
           CASE WHEN albums.release_year IS NOT NULL AND albums.release_year != '' AND albums.release_year != '0' THEN albums.release_year END AS sort_year
    FROM albums
    INNER JOIN artists pa ON pa.id = albums.artist_id
    WHERE albums.id IN (
            SELECT id FROM albums WHERE artist_id IN (${sql.join(ids)})
            UNION
            SELECT album_id FROM artist_albums WHERE artist_id IN (${sql.join(ids)}) AND role = 'collaborator'
          )
      AND EXISTS (SELECT 1 FROM tracks WHERE tracks.album_id = albums.id AND tracks.approved = true)
    ORDER BY has_release_year DESC, sort_year DESC, albums.title ASC
  `.execute(db)

  const albumTrackCounts = await countsService.trackCountsByAlbumIds(albumRows.rows.map((a) => a.id))

  const allFilteredAlbums = albumRows.rows.map((a) => ({
    id: a.id,
    title: a.title,
    release_year: a.release_year,
    image_path: a.image_path,
    artist: { id: a.primary_artist_id, name: a.primary_artist_name },
    has_collaborators: a.has_collaborators,
    track_count: albumTrackCounts.get(a.id) ?? 0,
    added_order: a.added_order,
  }))

  const singlesAlbumIds = allFilteredAlbums.filter(a => a.title === '_Singles').map(a => a.id)
  const albums = allFilteredAlbums.filter(a => a.title !== '_Singles')

  let singles: any[] = []
  if (singlesAlbumIds.length > 0) {
    const singlesRows = await db
      .selectFrom('tracks')
      .innerJoin('artists as ta', 'ta.id', 'tracks.artist_id')
      .innerJoin('albums', 'albums.id', 'tracks.album_id')
      .select([
        'tracks.id',
        'tracks.title',
        'tracks.duration_sec',
        'tracks.track_number',
        'ta.id as artist_id',
        'ta.name as artist_name',
        'albums.id as album_id',
        'albums.title as album_title',
        'albums.release_year as album_release_year',
      ])
      .where('tracks.album_id', 'in', singlesAlbumIds)
      .where('tracks.approved', '=', true)
      .orderBy('tracks.track_number', 'asc')
      .execute()

    singlesRows.sort((a, b) => (parseInt(a.track_number ?? '0') || 0) - (parseInt(b.track_number ?? '0') || 0))

    singles = singlesRows.map(t => ({
      id: t.id,
      title: t.title,
      duration: t.duration_sec,
      track_number: t.track_number,
      artist: { id: t.artist_id, name: t.artist_name },
      album: { id: t.album_id, title: t.album_title, release_year: t.album_release_year, artist: { id, name } },
      image_path: imagePath,
      url: `${streamBase(c)}/stream/${t.id}`,
      download_url: `${streamBase(c)}/download/${t.id}`,
    }))
  }

  return { albums, singles }
}

export async function fetchRandomArtists(size: number, tagIds: number[] | null) {
  const rows = tagIds
    ? (tagIds.length === 0
        ? { rows: [] }
        : await sql<any>`
            WITH eligible_artist_ids AS (
              SELECT DISTINCT a.id
              FROM artists a
              INNER JOIN artists_tags at ON at.artist_id = a.id
              WHERE at.tag_id IN (${sql.join(tagIds)})
                AND a.image_path IS NOT NULL
                AND a.alias_of_artist_id IS NULL
                AND (EXISTS (SELECT 1 FROM albums al WHERE al.artist_id = a.id)
                  OR EXISTS (SELECT 1 FROM albums al INNER JOIN artists x ON x.id = al.artist_id WHERE x.alias_of_artist_id = a.id))
            ),
            random_ids AS (
              SELECT id FROM eligible_artist_ids ORDER BY random() LIMIT ${size}
            )
            SELECT a.*
            FROM artists a
            INNER JOIN random_ids r ON a.id = r.id
          `.execute(db))
    : await sql<any>`
        WITH eligible_artist_ids AS (
          SELECT DISTINCT a.id
          FROM artists a
          WHERE a.image_path IS NOT NULL
            AND a.alias_of_artist_id IS NULL
            AND (EXISTS (SELECT 1 FROM albums al WHERE al.artist_id = a.id)
              OR EXISTS (SELECT 1 FROM albums al INNER JOIN artists x ON x.id = al.artist_id WHERE x.alias_of_artist_id = a.id))
        ),
        random_ids AS (
          SELECT id FROM eligible_artist_ids ORDER BY random() LIMIT ${size}
        )
        SELECT a.*
        FROM artists a
        INNER JOIN random_ids r ON a.id = r.id
      `.execute(db)

  const artistIds = rows.rows.map((row: any) => row.id)
  const albumCounts = await countsService.albumCountsByArtistIds(artistIds)

  return rows.rows.map((row: any) => ({
    ...row,
    album_count: albumCounts.get(row.id) ?? 0,
  }))
}

// GET /artists/random?size=N&profileId=N — gated: this powers the logged-in
// Home feed and must not become a public catalog-browsing endpoint just
// because /artist/:id (below, in this same router) is public. An unrecognized
// or non-numeric profileId means "no match", never an error.
artists.get('/random', requireAuth, async (c) => {
  const size = Math.min(parseInt(c.req.query('size') ?? '10'), 200)
  const tagIds = await resolveProfileTagIds(c.req.query('profileId'))

  return c.json(await fetchRandomArtists(size, tagIds))
})

// GET /artist/:id/summary
// The page's second chance at a Wikipedia summary; see GET /album/:id/summary.
artists.get('/:id/summary', async (c) => {
  const id = parseInt(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'Not found' }, 404)
  const artist = await db
    .selectFrom('artists')
    .select(['name', 'wikipedia'])
    .where('id', '=', id)
    .executeTakeFirst()
  if (!artist) return c.json({ error: 'Not found' }, 404)
  const summary = await getArtistSummary(artist.name, artist.wikipedia)
  return c.json({ summary })
})

// GET /artist/:id
artists.get('/:id', async (c) => {
  const id = parseInt(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ error: 'Not found' }, 404)

  const artist = await db
    .selectFrom('artists')
    .selectAll()
    .where('id', '=', id)
    .executeTakeFirst()

  if (!artist) return c.json({ error: 'Not found' }, 404)

  // Started now so the Wikipedia round trip overlaps the queries below. Callers
  // that never show it (the jukebox) send ?summary=0 to skip it outright.
  const summaryPromise = c.req.query('summary') === '0'
    ? Promise.resolve(null)
    : withDeadline(getArtistSummary(artist.name, artist.wikipedia))

  // A collaboration (role='collaborator') is treated as a full release for
  // every artist on it, not just its primary owner — so this pulls in both
  // albums this artist owns outright AND albums where they're credited as a
  // collaborator (e.g. "The Union" appears on both Elton John's and Leon
  // Russell's own album list, not tucked away in "Appears On"). Every other
  // non-primary role (featured/guest/compilation) stays out of this list —
  // see appears_on below.
  // Independent of each other, so run them concurrently instead of one round trip at a time.
  // The main artist's aliases (empty for an alias or a plain artist), and the
  // main this artist is an alias of. Only a main artist widens its queries.
  const aliases = await aliasesOf(artist.id)
  const ids = [artist.id, ...aliases.map((a) => a.id)]

  const [alias_of, discography, appearsOnRows, performancesRows, trackCreditRows, relationRows, memberOfRows, similarRows] = await Promise.all([
    aliasOf(artist.id),
    fetchArtistDiscography(c, ids, artist.name, artist.image_path),
    db
      .selectFrom('artist_albums')
      .innerJoin('albums', 'albums.id', 'artist_albums.album_id')
      .innerJoin('artists as al_artist', 'al_artist.id', 'albums.artist_id')
      .select([
        'albums.id',
        'albums.title',
        'albums.release_year',
        'albums.image_path',
        'al_artist.id as primary_artist_id',
        'al_artist.name as primary_artist_name',
      ])
      .where('artist_albums.artist_id', 'in', ids)
      .where((eb) => eb.or([
        eb('artist_albums.role', 'not in', ['primary', 'collaborator', 'composer', 'performer']),
        // A 'primary' credit on an album someone else owns (e.g. left by an older
        // compilation merge) is still an appearance, not a dead row.
        eb.and([eb('artist_albums.role', '=', 'primary'), eb('albums.artist_id', 'not in', ids)]),
      ]))
      .orderBy('albums.release_year', 'asc')
      .execute(),
    db
      .selectFrom('artist_albums')
      .innerJoin('albums', 'albums.id', 'artist_albums.album_id')
      .innerJoin('artists as al_artist', 'al_artist.id', 'albums.artist_id')
      .select([
        'albums.id',
        'albums.title',
        'albums.release_year',
        'albums.image_path',
        'al_artist.id as primary_artist_id',
        'al_artist.name as primary_artist_name',
      ])
      .where('artist_albums.artist_id', 'in', ids)
      .where('artist_albums.role', 'in', ['composer', 'performer'])
      .orderBy('albums.release_year', 'asc')
      .execute(),
    sql<{
      id: number
      title: string
      release_year: string | null
      image_path: string | null
      primary_artist_id: number
      primary_artist_name: string
    }>`
      SELECT DISTINCT albums.id, albums.title, albums.release_year, albums.image_path,
             al_artist.id AS primary_artist_id, al_artist.name AS primary_artist_name
      FROM tracks
      INNER JOIN albums ON albums.id = tracks.album_id
      INNER JOIN artists al_artist ON al_artist.id = albums.artist_id
      WHERE tracks.artist_id IN (${sql.join(ids)})
        AND tracks.approved = true
        AND albums.artist_id NOT IN (${sql.join(ids)})
        AND NOT EXISTS (
          SELECT 1 FROM artist_albums
          WHERE artist_albums.album_id = albums.id AND artist_albums.artist_id IN (${sql.join(ids)})
        )
    `.execute(db),
    db
      .selectFrom('artist_relations')
      .innerJoin('artists as ra', 'ra.id', 'artist_relations.related_artist_id')
      .select(['ra.id', 'ra.name', 'artist_relations.kind', 'artist_relations.source'])
      .where('artist_relations.artist_id', '=', id)
      .where('artist_relations.is_hidden', '=', false)
      .orderBy('ra.name', 'asc')
      .execute(),
    db
      .selectFrom('artist_relations')
      .innerJoin('artists as ga', 'ga.id', 'artist_relations.artist_id')
      .select(['ga.id', 'ga.name', 'ga.image_path'])
      .where('artist_relations.related_artist_id', 'in', ids)
      .where('artist_relations.kind', '=', 'member')
      .orderBy('ga.name', 'asc')
      .execute(),
    db
      .selectFrom('artist_relations as ar')
      .innerJoin('artists as ra', 'ra.id', 'ar.related_artist_id')
      .select([
        'ra.id',
        'ra.name',
        'ar.similarity',
        sql<boolean>`EXISTS(
          SELECT 1 FROM tracks t
          INNER JOIN albums al ON al.id = t.album_id
          WHERE al.artist_id = ra.id AND t.approved = true
        )`.as('has_tracks'),
      ])
      .where('ar.artist_id', '=', id)
      .where('ar.kind', '=', 'similar')
      .where(eb => eb.or([
        eb.and([
          eb('ar.source', '=', 'lastfm'),
          eb('ar.similarity', '>=', SIMILAR_ARTIST_MIN_SIMILARITY),
        ]),
        eb('ar.force_show', '=', true),
      ]))
      .where('ar.is_hidden', '=', false)
      .orderBy('ar.similarity', 'desc')
      .execute(),
  ])
  const { albums: filteredAlbums, singles: ownSingles } = discography

  // A group two aliases both belong to is listed once; an album already in
  // `albums` is never also an appearance or performance.
  const memberGroups = [...new Map(memberOfRows.map((g) => [g.id, g])).values()]
  const ownAlbumIds = new Set(filteredAlbums.map((a) => a.id))
  const appearsOnAlbums = [...new Map(
    [...appearsOnRows, ...trackCreditRows.rows].filter((a) => !ownAlbumIds.has(a.id)).map((a) => [a.id, a]),
  ).values()]
  const performanceAlbums = [...new Map(
    performancesRows.filter((a) => !ownAlbumIds.has(a.id)).map((a) => [a.id, a]),
  ).values()]


  // Classical composer/performer credits — kept out of appears_on (composer
  // and performer are full-recording credits, not guest/featured spots) and
  // shown as their own section instead. Symmetric: whichever role isn't this
  // artist's role on a given album is the "primary_artist" they performed
  // with/composed for, since exactly one of composer/performer is the
  // album's actual primary artist and the other is this secondary credit.

  // One count query and the member groups' discographies, concurrently. Counts
  // are keyed by album id, so a single map serves performances and appears_on.
  const [albumTrackCounts, groupDiscographies] = await Promise.all([
    countsService.trackCountsByAlbumIds([
      ...performanceAlbums.map(a => a.id),
      ...appearsOnAlbums.map(a => a.id),
    ]),
    // Each group's own discography, shown as a section on the member's page
    // (one-directional — a group's own page doesn't pull in its members'
    // other work). Groups with no approved-track albums are omitted below
    // rather than shown as an empty section.
    Promise.all(memberGroups.map((g) => fetchArtistDiscography(c, [g.id], g.name, g.image_path))),
  ])

  const performances = performanceAlbums.map(a => ({
    id: a.id,
    title: a.title,
    release_year: a.release_year,
    image_path: a.image_path,
    artist: { id: a.primary_artist_id, name: a.primary_artist_name },
    track_count: albumTrackCounts.get(a.id) ?? 0,
  }))

  // Albums where this artist has a track credit (tracks.artist_id) but isn't
  // the album's primary artist and isn't already covered by an artist_albums
  // secondary-credit row above — e.g. a compilation track (Easy Rider's
  // Steppenwolf track showing on Steppenwolf's own artist page).

  const appears_on = appearsOnAlbums.map(a => ({
    id: a.id,
    title: a.title,
    release_year: a.release_year,
    image_path: a.image_path,
    artist: { id: a.primary_artist_id, name: a.primary_artist_name },
    track_count: albumTrackCounts.get(a.id) ?? 0,
  }))


  const related_artists = relationRows.filter(r => r.kind === 'related' && r.source === 'manual').map(r => ({ id: r.id, name: r.name }))
  const members = relationRows.filter(r => r.kind === 'member').map(r => ({ id: r.id, name: r.name }))


  const group_albums = memberGroups
    .map((g, i) => ({ group: { id: g.id, name: g.name }, albums: groupDiscographies[i].albums }))
    .filter((g) => g.albums.length > 0)
  const singles = [...ownSingles, ...groupDiscographies.flatMap((d) => d.singles)]

  const similar_artists = similarRows.map(r => ({
    id: r.id,
    name: r.name,
    similarity: r.similarity,
    has_tracks: r.has_tracks,
  }))

  const summary = await summaryPromise
  const has_popular_tracks = await hasPopularTracks(artist.id)

  return c.json({ artist, has_popular_tracks, summary: summary ?? {}, albums: filteredAlbums, singles, appears_on, performances, related_artists, members, group_albums, similar_artists, alias_of, aliases })
})

// POST /artist/:id/tracks/random — powers Shuffle Artist playback mode. Returns a random
// batch of tracks from this artist's own discography (their own albums plus any they're
// credited as a 'collaborator' on — the same album set fetchArtistDiscography above uses for
// the artist page's own albums grid, including the "_Singles" pseudo-album), shaped exactly
// like GET /album/:id's track objects. Deliberately excludes "Appears On"/"Performances"
// credits (guest/featured/composer/performer spots on other artists' releases) — this is a
// shuffle of the artist's own catalog, not everything they've ever touched. The exception
// (#112): an artist whose own catalog holds nothing but "_Singles" (or nothing at all, e.g.
// songs only on compilations) also gets the tracks credited to them elsewhere.
artists.post('/:id/tracks/random', async (c) => {
  const artistId = parseInt(c.req.param('id'))
  if (!Number.isInteger(artistId)) return c.json({ error: 'Not found' }, 404)

  const artist = await db.selectFrom('artists').select('id').where('id', '=', artistId).executeTakeFirst()
  if (!artist) return c.json({ error: 'Not found' }, 404)

  const body = await c.req.json().catch(() => ({} as any))
  const limit = Math.min(Math.max(parseInt(body.limit) || 25, 1), 100)
  const excludeTrackIds: number[] = Array.isArray(body.excludeTrackIds)
    ? body.excludeTrackIds.filter((id: any) => Number.isInteger(id))
    : []

  const ids = await artistIdsWithAliases(artistId)
  const ownAlbums = sql`
    SELECT id FROM albums WHERE artist_id IN (${sql.join(ids)})
    UNION
    SELECT album_id FROM artist_albums WHERE artist_id IN (${sql.join(ids)}) AND role = 'collaborator'
  `
  const hasOwnAlbumTracks = (await sql<{ found: boolean }>`
    SELECT EXISTS (
      SELECT 1 FROM albums al
      INNER JOIN tracks t ON t.album_id = al.id AND t.approved = true
      WHERE al.id IN (${ownAlbums}) AND al.title IS DISTINCT FROM '_Singles'
    ) AS found
  `.execute(db)).rows[0].found
  // A UNION of id lists, not an OR on t.artist_id. Each list repeats approved = true:
  // the indexes on album_id and artist_id only cover approved tracks.
  const albumTracks = sql`SELECT id FROM tracks WHERE approved = true AND album_id IN (${ownAlbums})`
  const trackIds = hasOwnAlbumTracks
    ? albumTracks
    : sql`${albumTracks} UNION SELECT id FROM tracks WHERE approved = true AND artist_id IN (${sql.join(ids)})`
  const rows = await sql<any>`
    SELECT t.id, t.title, t.track_number, t.duration_sec,
           al.id as album_id, al.title as album_title, al.image_path as album_image_path, al.release_year as album_release_year,
           ar.id as artist_id, ar.name as artist_name,
           track_ar.id as track_artist_id, track_ar.name as track_artist_name
    FROM tracks t
    INNER JOIN albums al ON al.id = t.album_id
    INNER JOIN artists ar ON ar.id = al.artist_id
    LEFT JOIN artists track_ar ON track_ar.id = t.artist_id
    WHERE t.approved = true AND t.id IN (${trackIds})
      ${excludeTrackIds.length ? sql`AND t.id NOT IN (${sql.join(excludeTrackIds)})` : sql``}
    ORDER BY random()
    LIMIT ${limit}
  `.execute(db)

  const tracks = rows.rows.map((t: any) => toTrackJson(c, t))

  return c.json({ tracks })
})

// Track object in the shape GET /album/:id returns, from a row with the album/artist joins above.
function toTrackJson(c: Context, t: any) {
  return {
    id: t.id,
    title: t.title,
    track_number: t.track_number,
    duration: t.duration_sec,
    album: { id: t.album_id, title: t.album_title, release_year: t.album_release_year, artist: { id: t.artist_id, name: t.artist_name } },
    artist: { id: t.track_artist_id ?? t.artist_id, name: t.track_artist_name ?? t.artist_name },
    image_path: t.album_image_path,
    url: `${streamBase(c)}/stream/${t.id}`,
    download_url: `${streamBase(c)}/download/${t.id}`,
  }
}

// GET /artist/:id/tracks/top — the artist's popular approved tracks (see
// services/trackPopularity.ts for the rule): admin-flagged first, then by
// ListenBrainz listen count, one copy per recording. Alias-aware like /tracks/random.
artists.get('/:id/tracks/top', async (c) => {
  const artistId = parseInt(c.req.param('id'))
  if (!Number.isInteger(artistId)) return c.json({ error: 'Not found' }, 404)
  const artist = await db.selectFrom('artists').select('id').where('id', '=', artistId).executeTakeFirst()
  if (!artist) return c.json({ error: 'Not found' }, 404)
  const rows = await popularTracksForArtist(artistId)
  return c.json({ tracks: rows.map((t) => toTrackJson(c, t)) })
})

export default artists

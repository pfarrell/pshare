import { Kysely, sql } from 'kysely'
import type { Context } from 'hono'
import pg from 'pg'
import { db, Database, pool } from '../db/database.js'
import { streamBase } from '../db/streamUrl.js'
import { countsService } from './countsService.js'
import { albumTagMatchSql, playlistTagMatchSql, collectionTagMatchSql, trackTagMatchSql } from './profileFilter.js'

export const EXACT_MATCH_SCORE = 2.0
export const FUZZY_SIMILARITY_THRESHOLD = 0.24
export const RESULT_LIMIT = 30

function buildSearchClauses(exactOnly: boolean, tagParamIndex: number | null): { exactClauses: string; fuzzyClauses: string } {
  // Artist branches join to the artist's own tag rows. Album, Playlist and
  // Collection branches use the shared predicates in profileFilter.ts (an
  // album also matches via its artist's tags; a collection also matches via
  // any album it contains).
  const tagParam = `$${tagParamIndex}`
  const albumTagFilter = tagParamIndex ? `AND ${albumTagMatchSql('a', tagParam)}` : ''
  const playlistTagFilter = tagParamIndex ? `AND ${playlistTagMatchSql('playlists', tagParam)}` : ''
  const collectionTagFilter = tagParamIndex ? `AND ${collectionTagMatchSql('collections', tagParam)}` : ''
  const artistTagJoin = tagParamIndex
    ? `INNER JOIN artists_tags stag ON stag.artist_id = a.id AND stag.tag_id = ANY($${tagParamIndex})`
    : ''

  const exactClauses = `
    (SELECT DISTINCT ON (a.id) 'Album' AS model_type, a.id, ${EXACT_MATCH_SCORE} AS similarity_score
      FROM albums a
      INNER JOIN tracks t ON t.album_id = a.id AND t.approved = true
      WHERE f_unaccent(lower(a.title)) ILIKE f_unaccent(lower($1))
        AND a.title != '_Singles'
        ${albumTagFilter}
      ORDER BY a.id)
    UNION ALL
    (SELECT DISTINCT ON (a.id) 'Artist' AS model_type, a.id, ${EXACT_MATCH_SCORE} AS similarity_score
      FROM artists a
      INNER JOIN albums al ON al.artist_id = a.id
      INNER JOIN tracks t ON t.album_id = al.id AND t.approved = true
      ${artistTagJoin}
      WHERE f_unaccent(lower(a.name)) ILIKE f_unaccent(lower($1))
      ORDER BY a.id)
    UNION ALL
    (SELECT DISTINCT ON (a.id) 'Artist' AS model_type, a.id, ${EXACT_MATCH_SCORE} AS similarity_score
      FROM artists a
      INNER JOIN tracks t ON t.artist_id = a.id AND t.approved = true
      ${artistTagJoin}
      WHERE f_unaccent(lower(a.name)) ILIKE f_unaccent(lower($1))
      ORDER BY a.id)
    UNION ALL
    (SELECT DISTINCT ON (id) 'Playlist' AS model_type, id, ${EXACT_MATCH_SCORE} AS similarity_score
      FROM playlists
      WHERE f_unaccent(lower(name)) ILIKE f_unaccent(lower($1))
        ${playlistTagFilter}
      ORDER BY id)
    UNION ALL
    (SELECT DISTINCT ON (id) 'Collection' AS model_type, id, ${EXACT_MATCH_SCORE} AS similarity_score
      FROM collections
      WHERE f_unaccent(lower(name)) ILIKE f_unaccent(lower($1))
        ${collectionTagFilter}
      ORDER BY id)
  `

  const fuzzyClauses = exactOnly
    ? ''
    : `
    UNION ALL
    (SELECT model_type, id, similarity_score FROM (
      SELECT 'Album' AS model_type, a.id,
        similarity(f_unaccent(lower(a.title)), f_unaccent(lower($2))) AS similarity_score,
        ROW_NUMBER() OVER(PARTITION BY a.id ORDER BY similarity(f_unaccent(lower(a.title)), f_unaccent(lower($2))) DESC) AS rn
      FROM albums a
      INNER JOIN tracks t ON t.album_id = a.id AND t.approved = true
      WHERE f_unaccent(lower(a.title)) % f_unaccent(lower($2))
        AND a.title != '_Singles'
        ${albumTagFilter}
    ) ranked WHERE rn = 1)
    UNION ALL
    (SELECT model_type, id, similarity_score FROM (
      SELECT 'Artist' AS model_type, a.id,
        similarity(f_unaccent(lower(a.name)), f_unaccent(lower($2))) AS similarity_score,
        ROW_NUMBER() OVER(PARTITION BY a.id ORDER BY similarity(f_unaccent(lower(a.name)), f_unaccent(lower($2))) DESC) AS rn
      FROM artists a
      INNER JOIN albums al ON al.artist_id = a.id
      INNER JOIN tracks t ON t.album_id = al.id AND t.approved = true
      ${artistTagJoin}
      WHERE f_unaccent(lower(a.name)) % f_unaccent(lower($2))
    ) ranked WHERE rn = 1)
    UNION ALL
    (SELECT model_type, id, similarity_score FROM (
      SELECT 'Artist' AS model_type, a.id,
        similarity(f_unaccent(lower(a.name)), f_unaccent(lower($2))) AS similarity_score,
        ROW_NUMBER() OVER(PARTITION BY a.id ORDER BY similarity(f_unaccent(lower(a.name)), f_unaccent(lower($2))) DESC) AS rn
      FROM artists a
      INNER JOIN tracks t ON t.artist_id = a.id AND t.approved = true
      ${artistTagJoin}
      WHERE f_unaccent(lower(a.name)) % f_unaccent(lower($2))
    ) ranked WHERE rn = 1)
    UNION ALL
    (SELECT model_type, id, similarity_score FROM (
      SELECT 'Playlist' AS model_type, id,
        similarity(f_unaccent(lower(name)), f_unaccent(lower($2))) AS similarity_score,
        ROW_NUMBER() OVER(PARTITION BY id ORDER BY similarity(f_unaccent(lower(name)), f_unaccent(lower($2))) DESC) AS rn
      FROM playlists
      WHERE f_unaccent(lower(name)) % f_unaccent(lower($2))
        ${playlistTagFilter}
    ) ranked WHERE rn = 1)
    UNION ALL
    (SELECT model_type, id, similarity_score FROM (
      SELECT 'Collection' AS model_type, id,
        similarity(f_unaccent(lower(name)), f_unaccent(lower($2))) AS similarity_score,
        ROW_NUMBER() OVER(PARTITION BY id ORDER BY similarity(f_unaccent(lower(name)), f_unaccent(lower($2))) DESC) AS rn
      FROM collections
      WHERE f_unaccent(lower(name)) % f_unaccent(lower($2))
        ${collectionTagFilter}
    ) ranked WHERE rn = 1)
  `

  return { exactClauses, fuzzyClauses }
}

// Big Buttons keypad search (#96, #112). `taps` holds the characters each tap
// covers, already validated as [a-z0-9]+, so they are safe inside a regex
// class. Matches the stored letter columns from the start of any word, running
// on across word breaks. The three patterns are: a match at all, the whole
// name, and a match at the start of the name (a leading "The" doesn't count).
function keypadPatterns(letters: string): [string, string, string] {
  return [`(^| )${letters}`, `^(the )?${letters}$`, `^(the )?${letters}`]
}

const keypadLetters = (taps: string[]) => taps.map((set) => `[${set}]`).join(' ?')

// From this many taps, a name or title also matches with one tap skipped (#113).
export const KEYPAD_NEAR_MIN_TAPS = 6

// The taps with one more, of any character, at each place between the first and
// the last.
const nearLetters = (taps: string[]) =>
  `(?:${taps
    .slice(1)
    .map((_, i) => `${keypadLetters(taps.slice(0, i + 1))} ?[a-z0-9] ?${keypadLetters(taps.slice(i + 1))}`)
    .join('|')})`

// What every near match also matches: one more tap leaves either the first half
// of the taps or the rest unbroken. Testing this first keeps the long pattern
// above off most rows; without it a 20-tap search takes seconds.
const nearNarrow = (taps: string[]) => {
  const half = Math.ceil(taps.length / 2)
  return `(^| )${keypadLetters(taps.slice(0, half))}|${keypadLetters(taps.slice(half))}`
}

interface KeypadPass {
  patterns: [string, string, string]
  // Checked before the patterns, and left out of them; null on the exact pass.
  narrow: string | null
  exclude: string | null
  limit: number
}

// The exact matches, then, when they leave rows empty, the near ones (#113),
// leaving out the exact ones so no row comes back twice.
async function withNearMatches<T>(
  taps: string[],
  limit: number,
  query: (pass: KeypadPass) => Promise<T[]>
): Promise<T[]> {
  const patterns = keypadPatterns(keypadLetters(taps))
  const exact = await query({ patterns, narrow: null, exclude: null, limit })
  if (exact.length >= limit || taps.length < KEYPAD_NEAR_MIN_TAPS) return exact
  const near = await query({
    patterns: keypadPatterns(nearLetters(taps)),
    narrow: nearNarrow(taps),
    exclude: patterns[0],
    limit: limit - exact.length,
  })
  return [...exact, ...near]
}

export interface KeypadName {
  kind: 'artist' | 'album' | 'playlist'
  id: number
  name: string
  subtitle: string
  favorite: boolean
}

// A dedicated client (not pool.query) is required here: the fuzzy branch needs
// `pg_trgm.similarity_threshold` set on the SAME connection as the parameterized
// SELECT that follows, so the GIN index (built for that threshold's `%` operator)
// is actually used. `SET` isn't parameterizable, but the threshold is a fixed
// internal constant, never user input, so inlining it is safe.
// Uses the shared pool: SET LOCAL is scoped to this BEGIN/COMMIT, so the
// threshold never leaks onto a connection Kysely later reuses.
async function runSearchQuery<T extends pg.QueryResultRow>(
  sqlText: string,
  params: unknown[],
  exactOnly: boolean
): Promise<T[]> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    if (!exactOnly) {
      await client.query(`SET LOCAL pg_trgm.similarity_threshold = ${FUZZY_SIMILARITY_THRESHOLD}`)
    }
    const { rows } = await client.query<T>(sqlText, params)
    await client.query('COMMIT')
    return rows
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export function createSearchService(db: Kysely<Database>) {
  return {
    async runUnionSearch(
      likeParam: string,
      filteredQ: string,
      exactOnly: boolean,
      limit: number,
      offset: number,
      tagIds: number[] | null = null
    ) {
      if (!Number.isInteger(limit) || limit < 0 || !Number.isInteger(offset) || offset < 0) {
        throw new Error('runUnionSearch: limit and offset must be non-negative integers')
      }

      // An empty tagIds array needs no special case: `= ANY($n)` with an
      // empty array matches zero rows in Postgres, so every branch comes
      // back empty on its own.
      const tagParamIndex = tagIds ? (exactOnly ? 2 : 3) : null
      const { exactClauses, fuzzyClauses } = buildSearchClauses(exactOnly, tagParamIndex)

      // Secondary sort keys (model_type, id) make ordering deterministic across
      // separate paginated queries — many rows tie at the exact-match score of
      // 2.0, and without a tiebreaker Postgres doesn't guarantee the same
      // relative order for tied rows on a later OFFSET query, which would let
      // page 2 re-show or skip rows from page 1.
      const searchSql = `
        SELECT q.model_type, q.id, q.similarity_score FROM (
          ${exactClauses}
          ${fuzzyClauses}
        ) q ORDER BY q.similarity_score DESC, q.model_type, q.id LIMIT ${limit} OFFSET ${offset}
      `

      const baseParams = exactOnly ? [likeParam] : [likeParam, filteredQ]
      const params = tagIds ? [...baseParams, tagIds] : baseParams
      return runSearchQuery<{ model_type: string; id: number; similarity_score: number }>(
        searchSql,
        params,
        exactOnly
      )
    },

    // Counts unique entities per type, not raw rows — the union's exact and
    // fuzzy branches can both match the same entity (UNION ALL, not UNION),
    // so a plain GROUP BY over the raw rows would overcount anything that
    // matched both branches.
    async countRankedResults(likeParam: string, filteredQ: string, exactOnly: boolean, tagIds: number[] | null = null) {
      // Same as runUnionSearch above: `ANY($n)` handles an empty tagIds array.
      const tagParamIndex = tagIds ? (exactOnly ? 2 : 3) : null
      const { exactClauses, fuzzyClauses } = buildSearchClauses(exactOnly, tagParamIndex)

      const countSql = `
        SELECT model_type, COUNT(*) AS count FROM (
          SELECT DISTINCT model_type, id FROM (
            ${exactClauses}
            ${fuzzyClauses}
          ) u
        ) deduped
        GROUP BY model_type
      `

      const baseParams = exactOnly ? [likeParam] : [likeParam, filteredQ]
      const params = tagIds ? [...baseParams, tagIds] : baseParams
      const rows = await runSearchQuery<{ model_type: string; count: string }>(countSql, params, exactOnly)

      const counts = { Album: 0, Artist: 0, Playlist: 0, Collection: 0 }
      for (const row of rows) {
        if (row.model_type in counts) {
          counts[row.model_type as keyof typeof counts] = parseInt(row.count, 10)
        }
      }
      return counts
    },

    async findTrackIds(likeParam: string, tagIds: number[] | null = null): Promise<number[]> {
      if (tagIds && tagIds.length === 0) return []

      const tagFilter = tagIds ? `AND ${trackTagMatchSql('tracks', '$2')}` : ''
      const params: unknown[] = tagIds ? [likeParam, tagIds] : [likeParam]

      const { rows } = await pool.query<{ id: number }>(
        `SELECT DISTINCT tracks.id FROM tracks
         WHERE f_unaccent(lower(tracks.title)) ILIKE f_unaccent(lower($1)) AND tracks.approved = true
         ${tagFilter}`,
        params
      )
      return rows.map((r) => r.id)
    },

    // Songs matching the taps: one row per title and artist, best first (the
    // same order as findKeypadNames, near matches last). Titles are ranked on
    // their letters alone before anything is joined, since two taps can match a
    // quarter of the library: copies of a title share its letters, so the best
    // `limit` songs are always among the best `limit` sets of letters.
    async findKeypadTrackIds(taps: string[], userId: number, limit: number): Promise<number[]> {
      return withNearMatches(taps, limit, async ({ patterns, narrow, exclude, limit: rowLimit }) => {
        const { rows } = await pool.query<{ id: number }>(
          `WITH top_titles AS (
             SELECT t.title_keys
             FROM tracks t
             LEFT JOIN favorites f ON f.user_id = $4 AND f.kind = 'track' AND f.target_id = t.id
             WHERE t.approved = true AND ($7::text IS NULL OR t.title_keys ~ $7) AND t.title_keys ~ $1
               AND ($6::text IS NULL OR t.title_keys !~ $6)
             GROUP BY t.title_keys
             ORDER BY (t.title_keys ~ $2) DESC, bool_or(f.id IS NOT NULL) DESC, (t.title_keys ~ $3) DESC, t.title_keys
             LIMIT $5
           ),
           songs AS (
             SELECT DISTINCT ON (title_group, artist_group) id, title_keys, title_group, favorite
             FROM (
               SELECT t.id, t.title_keys,
                 lower(t.title) COLLATE "C" AS title_group,
                 lower(coalesce(ta.name, aa.name, '')) COLLATE "C" AS artist_group,
                 EXISTS (SELECT 1 FROM favorites f WHERE f.user_id = $4 AND f.kind = 'track' AND f.target_id = t.id) AS favorite,
                 coalesce(NOT al.is_compilation, false) AS on_album
               FROM tracks t
               LEFT JOIN albums al ON al.id = t.album_id
               LEFT JOIN artists aa ON aa.id = al.artist_id
               LEFT JOIN artists ta ON ta.id = t.artist_id
               WHERE t.approved = true AND t.title_keys = ANY(ARRAY(SELECT title_keys FROM top_titles))
             ) copies
             ORDER BY title_group, artist_group, favorite DESC, on_album DESC, id
           )
           SELECT id FROM songs
           ORDER BY (title_keys ~ $2) DESC, favorite DESC, (title_keys ~ $3) DESC, title_keys, title_group, id
           LIMIT $5`,
          [...patterns, userId, rowLimit, exclude, narrow]
        )
        return rows.map((r) => r.id)
      })
    },

    // Artists, albums and playlists matching the taps (#112), best first: whole
    // name, then favorites, then start of the name, then alphabetical; near
    // matches (#113) follow all of these in the same order. Artists
    // are those with an approved track of their own or an album holding one;
    // albums exclude _Singles; playlists are those GET /playlists lists.
    async findKeypadNames(taps: string[], userId: number, limit: number): Promise<KeypadName[]> {
      return withNearMatches(taps, limit, async ({ patterns, narrow, exclude, limit: rowLimit }) => {
        const { rows } = await pool.query<KeypadName>(
          `WITH names AS (
             SELECT 'artist' AS kind, a.id, a.name, '' AS subtitle, a.name_keys AS keys
             FROM artists a
             -- Scalar subqueries, not EXISTS: ORed EXISTS reads every track twice,
             -- where these probe an index for just the artists whose name matched.
             WHERE ($7::text IS NULL OR a.name_keys ~ $7) AND a.name_keys ~ $1 AND ($6::text IS NULL OR a.name_keys !~ $6) AND (
               (SELECT true FROM tracks t WHERE t.artist_id = a.id AND t.approved = true LIMIT 1)
               OR (
                 SELECT true FROM albums al INNER JOIN tracks t ON t.album_id = al.id
                 WHERE al.artist_id = a.id AND t.approved = true LIMIT 1
               )
             )
             UNION ALL
             SELECT 'album', al.id, al.title, coalesce(aa.name, ''), al.title_keys
             FROM albums al
             INNER JOIN artists aa ON aa.id = al.artist_id
             WHERE ($7::text IS NULL OR al.title_keys ~ $7) AND al.title_keys ~ $1 AND ($6::text IS NULL OR al.title_keys !~ $6) AND al.title <> '_Singles'
               AND EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = al.id AND t.approved = true)
             UNION ALL
             SELECT 'playlist', p.id, p.name, '', p.name_keys
             FROM playlists p
             WHERE ($7::text IS NULL OR p.name_keys ~ $7) AND p.name_keys ~ $1 AND ($6::text IS NULL OR p.name_keys !~ $6) AND p.auto_generated IS NULL
           )
           SELECT kind, id, name, subtitle,
             EXISTS (SELECT 1 FROM favorites f WHERE f.user_id = $4 AND f.kind = n.kind AND f.target_id = n.id) AS favorite
           FROM names n
           ORDER BY (keys ~ $2) DESC, favorite DESC, (keys ~ $3) DESC, name COLLATE "und-x-icu", kind, id
           LIMIT $5`,
          [...patterns, userId, rowLimit, exclude, narrow]
        )
        return rows
      })
    },

    async fetchPlaylistsWithCounts(ids: number[]) {
      if (!ids?.length) return []

      const rows = await db.selectFrom('playlists').selectAll().where('id', 'in', ids).execute()
      const trackCounts = await countsService.trackCountsByPlaylistIds(ids)
      const byId = new Map(rows.map((r: any) => [r.id, { ...r, track_count: trackCounts.get(r.id) ?? 0 }]))
      return ids.map((id) => byId.get(id)).filter(Boolean)
    },

    async fetchCollectionsByIds(ids: number[]) {
      if (!ids?.length) return []

      const rows = await db
        .selectFrom('collections')
        .select(['id', 'name', 'image_path', 'updated_at'])
        .where('id', 'in', ids)
        .execute()
      const albumCounts = await countsService.albumCountsByCollectionIds(ids)
      const byId = new Map(rows.map((r: any) => [r.id, { ...r, album_count: albumCounts.get(r.id) ?? 0 }]))
      return ids.map((id) => byId.get(id)).filter(Boolean)
    },

    async fetchArtistsWithCounts(ids: number[]) {
      if (!ids?.length) return []

      const rows = await db
        .selectFrom('artists')
        .leftJoin('albums', 'albums.artist_id', 'artists.id')
        .leftJoin('tracks', 'tracks.artist_id', 'artists.id')
        .select((eb) => [
          'artists.id',
          'artists.name',
          'artists.image_path',
          'artists.wikipedia',
          'artists.created_at',
          'artists.updated_at',
          eb.fn.count<number>('albums.id').distinct().as('album_count'),
          eb.fn.count<number>('tracks.id').distinct().as('track_count'),
        ])
        .where('artists.id', 'in', ids)
        .where((eb) => eb.or([eb('tracks.approved', '=', true), eb('tracks.id', 'is', null)]))
        .groupBy(['artists.id', 'artists.name', 'artists.image_path', 'artists.wikipedia', 'artists.created_at', 'artists.updated_at'])
        .execute()

      const byId = new Map(rows.map((r: any) => [r.id, r]))
      return ids.map((id) => byId.get(id)).filter(Boolean)
    },

    async fetchAlbumsByIds(ids: number[]) {
      if (!ids?.length) return []
      const rows = await db
        .selectFrom('albums')
        .innerJoin('artists', 'artists.id', 'albums.artist_id')
        .leftJoin('tracks', 'tracks.album_id', 'albums.id')
        .select((eb) => [
          'albums.id', 'albums.title', 'albums.image_path', 'albums.release_year', 'albums.wikipedia',
          'artists.id as artist_id', 'artists.name as artist_name',
          eb.fn.count<number>('tracks.id').distinct().as('track_count'),
          sql<boolean>`EXISTS (
            SELECT 1 FROM artist_albums caa WHERE caa.album_id = albums.id AND caa.role = 'collaborator'
          )`.as('has_collaborators'),
        ])
        .where('albums.id', 'in', ids)
        .where((eb) => eb.or([eb('tracks.approved', '=', true), eb('tracks.id', 'is', null)]))
        .groupBy(['albums.id', 'albums.title', 'albums.image_path', 'albums.release_year', 'albums.wikipedia', 'artists.id', 'artists.name'])
        .execute()
      const byId = new Map(rows.map((r) => [r.id, { ...r, artist: { id: r.artist_id, name: r.artist_name } }]))
      return ids.map((id) => byId.get(id)).filter(Boolean)
    },

    async fetchTracksByIds(ids: number[], c: Context) {
      if (!ids?.length) return []
      const rows = await db
        .selectFrom('tracks')
        .leftJoin('albums', 'albums.id', 'tracks.album_id')
        .leftJoin('artists as album_artist', 'album_artist.id', 'albums.artist_id')
        .leftJoin('artists as track_artist', 'track_artist.id', 'tracks.artist_id')
        .select([
          'tracks.id',
          'tracks.title',
          'tracks.track_number',
          'tracks.duration_sec',
          'albums.id as album_id',
          'albums.title as album_title',
          'albums.image_path as album_image_path',
          'albums.release_year as album_release_year',
          'album_artist.id as album_artist_id',
          'album_artist.name as album_artist_name',
          'track_artist.id as track_artist_id',
          'track_artist.name as track_artist_name',
        ])
        .where('tracks.id', 'in', ids)
        .where('tracks.approved', '=', true)
        .execute()

      return rows.map((t) => ({
        id: t.id,
        title: t.title,
        track_number: t.track_number,
        duration: t.duration_sec,
        album: t.album_id ? { id: t.album_id, title: t.album_title, release_year: t.album_release_year, artist: { id: t.album_artist_id, name: t.album_artist_name } } : null,
        artist: { id: t.track_artist_id ?? t.album_artist_id, name: t.track_artist_name ?? t.album_artist_name },
        image_path: t.album_image_path,
        url: `${streamBase(c)}/stream/${t.id}`,
        download_url: `${streamBase(c)}/download/${t.id}`,
      }))
    },
  }
}

export const searchService = createSearchService(db)

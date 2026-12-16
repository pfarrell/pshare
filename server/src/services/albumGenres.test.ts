// server/src/services/albumGenres.test.ts
import 'dotenv/config'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { db } from '../db/database.js'
import { createArtist, createAlbum, cleanupFixtures } from '../test/fixtures.js'
import { getAlbumGenres } from './albumGenres.js'

const created: number[] = []
const tag = async (name: string, genreName: string | null = null) => {
  const n = `__g83_${process.pid}_${name}`
  const row = await db.insertInto('mb_tags')
    .values({ name: n, is_genre: genreName !== null, genre_name: genreName === null ? null : `__g83_${process.pid}_${genreName}` })
    .returning('id').executeTakeFirstOrThrow()
  created.push(row.id)
  return row.id
}
const G = (s: string) => `__g83_${process.pid}_${s}`

after(async () => {
  // tag rows cascade-clean only via their join rows (fixtures delete albums/artists)
  await cleanupFixtures()
  if (created.length) await db.deleteFrom('mb_tags').where('id', 'in', created).execute()
  await db.destroy()
})

const albumTags = (albumId: number, rows: [number, number][]) =>
  db.insertInto('album_mb_tags')
    .values(rows.map(([tag_id, tag_count]) => ({ album_id: albumId, source_mbid: 'x', tag_id, tag_count })))
    .execute()
const artistTags = (artistId: number, rows: [number, number][]) =>
  db.insertInto('artist_mb_tags')
    .values(rows.map(([tag_id, tag_count]) => ({ artist_id: artistId, source_mbid: 'x', tag_id, tag_count })))
    .execute()

test('keeps the top 3 genres by count, then name, and drops non-genres', async () => {
  const artist = await createArtist('ag-top3')
  const album = await createAlbum('ag-top3', artist.id)
  const [rock, pop, jazz, blues, live] = [
    await tag('rock', 'rock'), await tag('pop', 'pop'), await tag('jazz', 'jazz'),
    await tag('blues', 'blues'), await tag('seen live'),
  ]
  await albumTags(album.id, [[live, 99], [rock, 5], [pop, 5], [jazz, 5], [blues, 2]])
  const genres = await getAlbumGenres(album.id)
  assert.deepEqual(genres.map(g => g.genre), [G('jazz'), G('pop'), G('rock')])
  assert.deepEqual(genres.map(g => g.rank), [1, 2, 3])
  assert.ok(genres.every(g => g.source === 'album'))
})

test('higher count wins over name order', async () => {
  const artist = await createArtist('ag-order')
  const album = await createAlbum('ag-order', artist.id)
  const a = await tag('aaa', 'aaa'), z = await tag('zzz', 'zzz')
  await albumTags(album.id, [[a, 1], [z, 7]])
  assert.deepEqual((await getAlbumGenres(album.id)).map(g => g.genre), [G('zzz'), G('aaa')])
})

test('falls back to the primary artist when the album has no genre tags, labelled artist', async () => {
  const artist = await createArtist('ag-fallback')
  const album = await createAlbum('ag-fallback', artist.id)
  const folk = await tag('folk', 'folk'), live = await tag('live-only')
  await albumTags(album.id, [[live, 10]]) // album has tags, but none are genres
  await artistTags(artist.id, [[folk, 4]])
  const genres = await getAlbumGenres(album.id)
  assert.deepEqual(genres.map(g => [g.genre, g.source]), [[G('folk'), 'artist']])
})

test('does not use the artist when the album has its own genre tags', async () => {
  const artist = await createArtist('ag-own')
  const album = await createAlbum('ag-own', artist.id)
  const folk = await tag('folk2', 'folk2'), soul = await tag('soul', 'soul')
  await albumTags(album.id, [[soul, 1]])
  await artistTags(artist.id, [[folk, 50]])
  const genres = await getAlbumGenres(album.id)
  assert.deepEqual(genres.map(g => [g.genre, g.source]), [[G('soul'), 'album']])
})

test('artist fallback is also capped at 3', async () => {
  const artist = await createArtist('ag-cap')
  const album = await createAlbum('ag-cap', artist.id)
  const ids = [await tag('c1', 'c1'), await tag('c2', 'c2'), await tag('c3', 'c3'), await tag('c4', 'c4')]
  await artistTags(artist.id, ids.map((id, i) => [id, 10 - i] as [number, number]))
  assert.equal((await getAlbumGenres(album.id)).length, 3)
})

test('an album with neither has no genres', async () => {
  const artist = await createArtist('ag-none')
  const album = await createAlbum('ag-none', artist.id)
  assert.deepEqual(await getAlbumGenres(album.id), [])
})

test('alias-mapped tags show the canonical name once, at the higher count', async () => {
  const artist = await createArtist('ag-alias')
  const album = await createAlbum('ag-alias', artist.id)
  const canon = await tag('hip hop', 'hip hop')
  const alias = await tag('hip-hop', 'hip hop') // alias of the canonical genre
  await albumTags(album.id, [[canon, 3], [alias, 8]])
  const genres = await getAlbumGenres(album.id)
  assert.deepEqual(genres.map(g => [g.genre, g.count]), [[G('hip hop'), 8]])
})

test('the genre flag and genre_name must agree', async () => {
  await assert.rejects(
    db.insertInto('mb_tags').values({ name: G('bad'), is_genre: true, genre_name: null }).execute(),
    (err: unknown) => (err as { code?: string }).code === '23514',
  )
})

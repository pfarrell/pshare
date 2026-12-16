import 'dotenv/config'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import tracks from './tracks.js'
import { db } from '../../db/database.js'
import { createArtist, createAlbum, createMediaFile, createTrack, cleanupFixtures, fixtureName } from '../../test/fixtures.js'
import { isVariousArtists } from '../../utils/variousArtists.js'
import {
  previewMusicbrainzRefresh, applyMusicbrainzRefresh, findLibraryArtist,
  SKIP_NO_MBID, SKIP_NOT_IN_MIRROR, SKIP_NOT_FOUND, type RecordingLookup,
} from '../../services/adminTrackBulk.js'

// Fixtures that cleanupFixtures can't find by name prefix (blank titles/names).
const extraTrackIds: number[] = []
const extraArtistIds: number[] = []
after(async () => {
  if (extraTrackIds.length) await db.deleteFrom('tracks').where('id', 'in', extraTrackIds).execute()
  if (extraArtistIds.length) await db.deleteFrom('artists').where('id', 'in', extraArtistIds).execute()
  await cleanupFixtures()
})

const app = new Hono()
app.route('/', tracks)

const json = (path: string, body: unknown) =>
  app.request(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
const getTrack = (id: number) => db.selectFrom('tracks').selectAll().where('id', '=', id).executeTakeFirstOrThrow()

// ---- list filters ----

const ART = await createArtist('f-real')
const VARIOUS = await db.insertInto('artists').values({ name: 'Various Artists' }).returningAll().executeTakeFirstOrThrow()
extraArtistIds.push(VARIOUS.id)
const FALBUM = await createAlbum('f-album', ART.id)
const mf = await createMediaFile('f-mf')
await db.updateTable('media_files').set({ musicbrainz_recording_id: 'rec-f-1' }).where('id', '=', mf.id).execute()

const tOk = await createTrack('f-ok', FALBUM.id, ART.id)
const tMbid = await createTrack('f-mbid', FALBUM.id, ART.id, mf.id)
const tNoArtist = await createTrack('f-noartist', FALBUM.id, null)
const tOrphan = await createTrack('f-orphan', FALBUM.id, 2147483000)
const tBlankArtist = await createTrack('f-blankartist', FALBUM.id, null)
const blankArtist = await db.insertInto('artists').values({ name: '   ' }).returning('id').executeTakeFirstOrThrow()
extraArtistIds.push(blankArtist.id)
await db.updateTable('tracks').set({ artist_id: blankArtist.id }).where('id', '=', tBlankArtist.id).execute()
const tBlankTitle = await createTrack('f-blanktitle', FALBUM.id, ART.id)
await db.updateTable('tracks').set({ title: '  ' }).where('id', '=', tBlankTitle.id).execute()
extraTrackIds.push(tBlankTitle.id)
const tVarious = await createTrack('f-various', FALBUM.id, VARIOUS.id, null)
const mf2 = await createMediaFile('f-mf2')
await db.updateTable('media_files').set({ musicbrainz_recording_id: 'rec-f-2' }).where('id', '=', mf2.id).execute()
const tVariousMbid = await createTrack('f-variousmbid', FALBUM.id, VARIOUS.id, mf2.id)

const base = encodeURIComponent(fixtureName('f-album'))
const list = async (params = '') => {
  const res = await app.request(`/tracks?q=${base}&limit=200${params}`)
  assert.equal(res.status, 200)
  const body = await res.json()
  return new Set<number>(body.tracks.map((t: any) => t.id))
}
const ids = (...ts: { id: number }[]) => new Set(ts.map((t) => t.id))
const ALL = ids(tOk, tMbid, tNoArtist, tOrphan, tBlankArtist, tBlankTitle, tVarious, tVariousMbid)

test('GET /tracks with no filters lists every matching track', async () => {
  assert.deepEqual(await list(), ALL)
})

test('GET /tracks q matches title, artist and album, and escapes LIKE wildcards', async () => {
  const byTitle = await app.request(`/tracks?q=${encodeURIComponent(fixtureName('f-ok'))}`)
  assert.deepEqual(new Set((await byTitle.json()).tracks.map((t: any) => t.id)), ids(tOk))
  const byArtist = await app.request(`/tracks?q=${encodeURIComponent(fixtureName('f-real'))}&limit=200`)
  assert.ok((await byArtist.json()).tracks.some((t: any) => t.id === tOk.id))
  const wild = await app.request(`/tracks?q=${encodeURIComponent('%')}&limit=200`)
  const wildIds = (await wild.json()).tracks.map((t: any) => t.id)
  assert.ok(!wildIds.includes(tOk.id), 'a literal % must not act as a wildcard')
})

test('GET /tracks missingTitle finds blank titles only', async () => {
  assert.deepEqual(await list('&missingTitle=true'), ids(tBlankTitle))
})

test('GET /tracks missingArtist finds null, orphaned and blank-named artists', async () => {
  assert.deepEqual(await list('&missingArtist=true'), ids(tNoArtist, tOrphan, tBlankArtist))
})

test('GET /tracks various finds Various Artists tracks', async () => {
  assert.deepEqual(await list('&various=true'), ids(tVarious, tVariousMbid))
})

test('GET /tracks hasMbid true/false', async () => {
  assert.deepEqual(await list('&hasMbid=true'), ids(tMbid, tVariousMbid))
  const no = new Set(ALL)
  no.delete(tMbid.id); no.delete(tVariousMbid.id)
  assert.deepEqual(await list('&hasMbid=false'), no)
})

test('GET /tracks combines filters with AND', async () => {
  assert.deepEqual(await list('&various=true&hasMbid=true'), ids(tVariousMbid))
  assert.deepEqual(await list('&various=true&hasMbid=false'), ids(tVarious))
  assert.deepEqual(await list('&missingArtist=true&hasMbid=true'), new Set())
  assert.deepEqual(await list('&missingTitle=true&missingArtist=true'), new Set())
})

test('GET /tracks pages and reports pagination', async () => {
  const res = await app.request(`/tracks?q=${base}&limit=3&page=2`)
  const body = await res.json()
  assert.equal(body.tracks.length, 3)
  assert.equal(body.pagination.total, ALL.size)
  assert.equal(body.pagination.totalPages, Math.ceil(ALL.size / 3))
  assert.equal(body.pagination.page, 2)
  const row = body.tracks[0]
  assert.ok('artist_name' in row && 'album_title' in row && 'has_mbid' in row && 'track_number' in row)
})

test('isVariousArtists accepts the placeholder spellings only', () => {
  for (const n of ['Various', 'various artists', ' Various Artists ', 'VARIOUS']) assert.ok(isVariousArtists(n), n)
  for (const n of ['Various Artists Band', 'The Various', '']) assert.ok(!isVariousArtists(n), n)
})

// ---- preview ----

const lookupFrom = (map: Record<string, Awaited<ReturnType<RecordingLookup>>>): RecordingLookup =>
  async (mbid) => map[mbid] ?? null

test('preview reports skip reasons and proposes changes without writing', async () => {
  const a = await createArtist('p-artist')
  const album = await createAlbum('p-album', a.id)
  const file = await createMediaFile('p-mf')
  await db.updateTable('media_files').set({ musicbrainz_recording_id: 'rec-p-1' }).where('id', '=', file.id).execute()
  const file2 = await createMediaFile('p-mf2')
  await db.updateTable('media_files').set({ musicbrainz_recording_id: 'rec-p-missing' }).where('id', '=', file2.id).execute()
  const ok = await createTrack('p-ok', album.id, a.id, file.id)
  const noMbid = await createTrack('p-nombid', album.id, a.id)
  const notInMirror = await createTrack('p-nomirror', album.id, a.id, file2.id)

  const res = await previewMusicbrainzRefresh(
    [ok.id, noMbid.id, notInMirror.id, 2147483001],
    lookupFrom({ 'rec-p-1': { title: 'New Title', trackNumber: 7, artist: { name: 'Mirror Artist', gid: 'gid-p-1' } } }),
  )
  assert.equal(res.items.length, 1)
  assert.equal(res.items[0].trackId, ok.id)
  assert.equal(res.items[0].current.title, ok.title)
  assert.equal(res.items[0].proposed.title, 'New Title')
  assert.equal(res.items[0].proposed.trackNumber, 7)
  assert.deepEqual(res.items[0].proposed.artist, { name: 'Mirror Artist', mbid: 'gid-p-1', libraryArtistId: null })
  const reasons = Object.fromEntries(res.skipped.map((s) => [s.trackId, s.reason]))
  assert.equal(reasons[noMbid.id], SKIP_NO_MBID)
  assert.equal(reasons[notInMirror.id], SKIP_NOT_IN_MIRROR)
  assert.equal(reasons[2147483001], SKIP_NOT_FOUND)
  assert.equal((await getTrack(ok.id)).title, ok.title, 'preview must not write')
})

test('preview passes the album release MBID to the lookup', async () => {
  const a = await createArtist('p2-artist')
  const album = await createAlbum('p2-album', a.id)
  await db.updateTable('albums').set({ musicbrainz_id: 'release-p2' }).where('id', '=', album.id).execute()
  const file = await createMediaFile('p2-mf')
  await db.updateTable('media_files').set({ musicbrainz_recording_id: 'rec-p2' }).where('id', '=', file.id).execute()
  const t = await createTrack('p2-t', album.id, a.id, file.id)
  const seen: (string | undefined)[] = []
  await previewMusicbrainzRefresh([t.id], async (_m, rel) => { seen.push(rel); return { title: 'x', trackNumber: null, artist: null } })
  assert.deepEqual(seen, ['release-p2'])
})

test('POST /tracks/musicbrainz-preview validates trackIds', async () => {
  assert.equal((await json('/tracks/musicbrainz-preview', { trackIds: [] })).status, 400)
  assert.equal((await json('/tracks/musicbrainz-preview', { trackIds: ['x'] })).status, 400)
  assert.equal((await json('/tracks/musicbrainz-preview', {})).status, 400)
})

// ---- artist resolution ----

test('findLibraryArtist prefers musicbrainz_id, then normalized name; keeps aliases as-is', async () => {
  const byGid = await createArtist('r-gid')
  const gid = randomUUID()
  await db.updateTable('artists').set({ musicbrainz_id: gid }).where('id', '=', byGid.id).execute()
  const byName = await createArtist('r-name')
  const main = await createArtist('r-main')
  const alias = await createArtist('r-alias')
  await db.updateTable('artists').set({ alias_of_artist_id: main.id }).where('id', '=', alias.id).execute()

  assert.equal(await findLibraryArtist(db, { name: 'Totally Different', gid }), byGid.id)
  // normalized: case + punctuation folded
  assert.equal(await findLibraryArtist(db, { name: byName.name.toUpperCase().replace(/_/g, '-') }), byName.id)
  assert.equal(await findLibraryArtist(db, { name: alias.name, gid: 'nomatch' }), alias.id)
  assert.equal(await findLibraryArtist(db, { name: fixtureName('r-nothing') }), null)
  assert.equal(await findLibraryArtist(db, { name: '  !!  ' }), null)
})

// ---- apply ----

test('apply writes only changed fields, resolves artists, and never touches the album artist', async () => {
  const various = await createArtist('a-various')
  const album = await createAlbum('a-album', various.id)
  const real = await createArtist('a-real')
  const realGid = randomUUID()
  await db.updateTable('artists').set({ musicbrainz_id: realGid }).where('id', '=', real.id).execute()
  const t1 = await createTrack('a-t1', album.id, various.id)
  await db.updateTable('tracks').set({ track_number: '3' }).where('id', '=', t1.id).execute()
  const t2 = await createTrack('a-t2', album.id, various.id)
  const t3 = await createTrack('a-t3', album.id, various.id)
  const t4 = await createTrack('a-t4', album.id, various.id)
  const newName = fixtureName('a-created')
  const newGid = randomUUID()

  const before = await getTrack(t1.id)
  const res = await applyMusicbrainzRefresh([
    // title same as current, number same, artist by MBID -> only artist changes
    { trackId: t1.id, title: t1.title, trackNumber: 3, artist: { name: 'ignored', mbid: realGid } },
    // new artist is created with name + mbid, title also changes
    { trackId: t2.id, title: 'Renamed', artist: { name: newName, mbid: newGid } },
    // nothing differs
    { trackId: t3.id, title: t3.title },
    // same new artist again in the batch -> reused, not created twice
    { trackId: t4.id, artist: { name: newName, mbid: newGid } },
    { trackId: 2147483002, title: 'x' },
  ])

  assert.deepEqual(res.updated.find((u) => u.trackId === t1.id)?.fields, ['artist'])
  assert.deepEqual(res.updated.find((u) => u.trackId === t2.id)?.fields.sort(), ['artist', 'title'])
  assert.deepEqual(res.unchanged, [t3.id])
  assert.deepEqual(res.notFound, [2147483002])
  assert.equal(res.createdArtists.length, 1)

  const after1 = await getTrack(t1.id)
  assert.equal(after1.artist_id, real.id)
  assert.equal(after1.title, before.title)
  assert.equal(after1.track_number, '3')
  const created = await db.selectFrom('artists').selectAll().where('name', '=', newName).executeTakeFirstOrThrow()
  assert.equal(created.musicbrainz_id, newGid)
  assert.equal((await getTrack(t2.id)).artist_id, created.id)
  assert.equal((await getTrack(t4.id)).artist_id, created.id)
  assert.equal((await getTrack(t2.id)).title, 'Renamed')
  assert.equal((await getTrack(t3.id)).artist_id, various.id)
  const a = await db.selectFrom('albums').select('artist_id').where('id', '=', album.id).executeTakeFirstOrThrow()
  assert.equal(a.artist_id, various.id, 'album artist must not change')
})

test('apply matches an existing artist by name and keeps an alias as-is', async () => {
  const main = await createArtist('n-main')
  const alias = await createArtist('n-alias')
  await db.updateTable('artists').set({ alias_of_artist_id: main.id }).where('id', '=', alias.id).execute()
  const album = await createAlbum('n-album', main.id)
  const t = await createTrack('n-t', album.id, null)
  const res = await applyMusicbrainzRefresh([{ trackId: t.id, artist: { name: alias.name, mbid: randomUUID() } }])
  assert.equal(res.createdArtists.length, 0)
  assert.equal((await getTrack(t.id)).artist_id, alias.id)
  assert.equal((await db.selectFrom('artists').select('alias_of_artist_id').where('id', '=', alias.id).executeTakeFirstOrThrow()).alias_of_artist_id, main.id)
})

test('apply is atomic: a failure rolls back earlier rows', async () => {
  const a = await createArtist('x-artist')
  const album = await createAlbum('x-album', a.id)
  const t1 = await createTrack('x-t1', album.id, a.id)
  const t2 = await createTrack('x-t2', album.id, a.id)
  // Postgres rejects NUL in text, failing the second row after the first was written.
  await assert.rejects(applyMusicbrainzRefresh([
    { trackId: t1.id, title: 'Changed' },
    { trackId: t2.id, artist: { name: 'bad\u0000name' } },
  ]))
  assert.equal((await getTrack(t1.id)).title, t1.title)
})

test('POST /tracks/musicbrainz-apply validates input and applies', async () => {
  assert.equal((await json('/tracks/musicbrainz-apply', { items: [] })).status, 400)
  assert.equal((await json('/tracks/musicbrainz-apply', { items: [{ trackId: 1, title: '' }] })).status, 400)
  assert.equal((await json('/tracks/musicbrainz-apply', { items: [{ trackId: 1, trackNumber: 1.5 }] })).status, 400)
  assert.equal((await json('/tracks/musicbrainz-apply', { items: [{ trackId: 1, artist: { name: '' } }] })).status, 400)
  assert.equal((await json('/tracks/musicbrainz-apply', { items: [{ trackId: 1 }, { trackId: 1 }] })).status, 400)

  const a = await createArtist('ar-artist')
  const album = await createAlbum('ar-album', a.id)
  const t = await createTrack('ar-t', album.id, a.id)
  const res = await json('/tracks/musicbrainz-apply', { items: [{ trackId: t.id, title: 'Via Route', trackNumber: 4 }] })
  assert.equal(res.status, 200)
  const t2 = await getTrack(t.id)
  assert.equal(t2.title, 'Via Route')
  assert.equal(t2.track_number, '4')
})

// ---- bulk update ----

test('POST /tracks/bulk-update sets artist, or album, on all selected tracks only', async () => {
  const a = await createArtist('b-artist')
  const target = await createArtist('b-target')
  const album = await createAlbum('b-album', a.id)
  const album2 = await createAlbum('b-album2', a.id)
  const t1 = await createTrack('b-t1', album.id, a.id)
  const t2 = await createTrack('b-t2', album.id, a.id)
  const other = await createTrack('b-other', album.id, a.id)

  let res = await json('/tracks/bulk-update', { trackIds: [t1.id, t2.id], artistId: target.id })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { updated: 2 })
  assert.equal((await getTrack(t1.id)).artist_id, target.id)
  assert.equal((await getTrack(t2.id)).artist_id, target.id)
  assert.equal((await getTrack(other.id)).artist_id, a.id)
  assert.equal((await getTrack(t1.id)).album_id, album.id)

  res = await json('/tracks/bulk-update', { trackIds: [t1.id, t2.id], albumId: album2.id })
  assert.equal(res.status, 200)
  assert.equal((await getTrack(t1.id)).album_id, album2.id)
  assert.equal((await getTrack(other.id)).album_id, album.id)
  const alb = await db.selectFrom('albums').select('artist_id').where('id', '=', album2.id).executeTakeFirstOrThrow()
  assert.equal(alb.artist_id, a.id)
})

test('POST /tracks/bulk-update rejects bad input', async () => {
  const a = await createArtist('bv-artist')
  const album = await createAlbum('bv-album', a.id)
  const t = await createTrack('bv-t', album.id, a.id)
  assert.equal((await json('/tracks/bulk-update', { trackIds: [t.id] })).status, 400)
  assert.equal((await json('/tracks/bulk-update', { trackIds: [t.id], artistId: a.id, albumId: album.id })).status, 400)
  assert.equal((await json('/tracks/bulk-update', { trackIds: [], artistId: a.id })).status, 400)
  assert.equal((await json('/tracks/bulk-update', { trackIds: [t.id], artistId: 'x' })).status, 400)
  assert.equal((await json('/tracks/bulk-update', { trackIds: [t.id], artistId: 2147483000 })).status, 404)
  assert.equal((await json('/tracks/bulk-update', { trackIds: [t.id], albumId: 2147483000 })).status, 404)
  assert.equal((await getTrack(t.id)).artist_id, a.id)
})

test('apply treats a formatted stored track number as unchanged, and a null number as no change', async () => {
  const a = await createArtist('tn-artist')
  const album = await createAlbum('tn-album', a.id)
  const t = await createTrack('tn-t', album.id, a.id)
  await db.updateTable('tracks').set({ track_number: '01' }).where('id', '=', t.id).execute()
  const res = await applyMusicbrainzRefresh([{ trackId: t.id, trackNumber: 1 }])
  assert.deepEqual(res.unchanged, [t.id])
  assert.equal((await getTrack(t.id)).track_number, '01')
  assert.deepEqual((await applyMusicbrainzRefresh([{ trackId: t.id, trackNumber: null }])).unchanged, [t.id])
})

test('bulk routes reject more than 500 ids and out-of-range ids', async () => {
  const many = Array.from({ length: 501 }, (_, i) => i + 1)
  assert.equal((await json('/tracks/musicbrainz-preview', { trackIds: many })).status, 400)
  assert.equal((await json('/tracks/bulk-update', { trackIds: many, artistId: 1 })).status, 400)
  assert.equal((await json('/tracks/bulk-update', { trackIds: [99999999999], artistId: 1 })).status, 400)
  assert.equal((await json('/tracks/bulk-update', { trackIds: [1], artistId: 99999999999 })).status, 400)
})

test('GET /tracks missingArtist also matches an artist row with a null-safe blank name', async () => {
  assert.deepEqual(await list('&missingArtist=true&hasMbid=false'), ids(tNoArtist, tOrphan, tBlankArtist))
})

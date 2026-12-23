// server/src/services/trackPopularity.test.ts
import 'dotenv/config'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import { db } from '../db/database.js'
import artists from '../routes/artists.js'
import adminTracks from '../routes/admin/tracks.js'
import { createArtist, createAlbum, createTrack, createMediaFile, cleanupFixtures } from '../test/fixtures.js'
import { isPopular, normalizeTitle, POPULAR_LISTEN_FRACTION, popularTracksForArtist, hasPopularTracks } from './trackPopularity.js'
import { setAliasOf } from './artistAliases.js'
import { fetchTopRecordings, matchRecordings, saveListenCounts, libraryTracksForArtist, waitMsFromHeaders } from './listenbrainzPopularity.js'

after(cleanupFixtures)

const app = new Hono()
app.route('/artist', artists)
app.route('/admin', adminTracks)

const setPop = (trackId: number, manual: boolean | null, count: number | null) =>
  db.insertInto('track_popularity').values({ track_id: trackId, manual, listenbrainz_listen_count: count }).execute()

// ---- the rule ----
test('threshold is 25%', () => assert.equal(POPULAR_LISTEN_FRACTION, 0.25))

test('isPopular: auto uses 25% of the max count, inclusive', () => {
  assert.equal(isPopular(null, 250, 1000), true)
  assert.equal(isPopular(null, 249, 1000), false)
  assert.equal(isPopular(null, 1000, 1000), true)
})

test('isPopular: no count means not popular; no max means not popular', () => {
  assert.equal(isPopular(null, null, 1000), false)
  assert.equal(isPopular(null, 0, 0), false)
})

test('isPopular: manual flag always wins over the count', () => {
  assert.equal(isPopular(true, null, 1000), true)
  assert.equal(isPopular(true, 1, 1000), true)
  assert.equal(isPopular(false, 1000, 1000), false)
})

// ---- matching ----
test('normalizeTitle folds case, accents, punctuation and apostrophes', () => {
  assert.equal(normalizeTitle("Don't  Stop (Believin')"), 'dont stop believin')
  assert.equal(normalizeTitle('Café Del Mar'), 'cafe del mar')
})

test('matchRecordings: MBID first, then exact normalized title; others unmatched', () => {
  const recs = [
    { recording_mbid: 'AAA', recording_name: 'Hit Song', total_listen_count: 900 },
    { recording_mbid: 'bbb', recording_name: "Don't Stop", total_listen_count: 500 },
    { recording_mbid: 'ccc', recording_name: "Don't Stop", total_listen_count: 100 },
  ]
  const tracks = [
    { id: 1, title: 'Totally different title', recording_mbid: 'aaa' }, // by mbid (case-insensitive)
    { id: 2, title: 'dont stop', recording_mbid: null }, // by title, best count wins
    { id: 3, title: 'Hit Song', recording_mbid: 'zzz' }, // mbid not in LB -> falls back to title
    { id: 4, title: 'Not on LB', recording_mbid: null },
    { id: 5, title: 'Hit Song (Live)', recording_mbid: null }, // not exact
  ]
  assert.deepEqual(matchRecordings(recs, tracks), [
    { trackId: 1, listenCount: 900, by: 'mbid' },
    { trackId: 2, listenCount: 500, by: 'title' },
    { trackId: 3, listenCount: 900, by: 'title' },
  ])
})

test('saveListenCounts stores counts and keeps an admin manual flag', async () => {
  const ar = await createArtist('save-ar'); const al = await createAlbum('save-al', ar.id)
  const t = await createTrack('save-t', al.id, ar.id)
  await setPop(t.id, false, null)
  await saveListenCounts([{ trackId: t.id, listenCount: 42, by: 'mbid' }])
  const row = await db.selectFrom('track_popularity').selectAll().where('track_id', '=', t.id).executeTakeFirstOrThrow()
  assert.equal(row.manual, false)
  assert.equal(row.listenbrainz_listen_count, 42)
  assert.ok(row.listenbrainz_fetched_at)
})

test('libraryTracksForArtist returns approved tracks with their recording mbid', async () => {
  const ar = await createArtist('lib-ar'); const al = await createAlbum('lib-al', ar.id)
  const mf = await createMediaFile('lib-mf')
  await db.updateTable('media_files').set({ musicbrainz_recording_id: 'mbid-lib' }).where('id', '=', mf.id).execute()
  const t = await createTrack('lib-t', al.id, ar.id, mf.id)
  const hidden = await createTrack('lib-hidden', al.id, ar.id)
  await db.updateTable('tracks').set({ approved: false }).where('id', '=', hidden.id).execute()
  const rows = await libraryTracksForArtist(ar.id)
  assert.deepEqual(rows.map((r) => [r.id, r.recording_mbid]), [[t.id, 'mbid-lib']])
})

// ---- ListenBrainz client with mocked responses ----
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers })

test('fetchTopRecordings parses the response and sends a generic User-Agent', async () => {
  let seen: any
  const fetchImpl = (async (url: string, init: any) => {
    seen = { url, init }
    return json([{ recording_mbid: 'm1', recording_name: 'A', total_listen_count: 10 }, { junk: true }])
  }) as unknown as typeof fetch
  const out = await fetchTopRecordings('artist-mbid-1', { fetchImpl, sleep: async () => {} })
  assert.deepEqual(out, [{ recording_mbid: 'm1', recording_name: 'A', total_listen_count: 10 }])
  assert.ok(seen.url.endsWith('/1/popularity/top-recordings-for-artist/artist-mbid-1'))
  assert.match(seen.init.headers['User-Agent'], /^pshare-popularity-backfill/)
})

test('fetchTopRecordings returns [] on 404', async () => {
  const fetchImpl = (async () => json({}, 404)) as unknown as typeof fetch
  assert.deepEqual(await fetchTopRecordings('x', { fetchImpl, sleep: async () => {} }), [])
})

test('fetchTopRecordings waits and retries on 429, honoring Retry-After', async () => {
  const sleeps: number[] = []
  let calls = 0
  const fetchImpl = (async () => {
    calls++
    return calls === 1 ? json({}, 429, { 'retry-after': '3' }) : json([])
  }) as unknown as typeof fetch
  await fetchTopRecordings('x', { fetchImpl, sleep: async (ms) => { sleeps.push(ms) } })
  assert.equal(calls, 2)
  assert.ok(sleeps.some((ms) => ms > 0 && ms <= 3000 + 5), `slept ${sleeps}`)
})

test('fetchTopRecordings throws on other errors and gives up after repeated 429s', async () => {
  await assert.rejects(fetchTopRecordings('x', { fetchImpl: (async () => json({}, 500)) as unknown as typeof fetch, sleep: async () => {} }), /500/)
  await assert.rejects(
    fetchTopRecordings('x', { fetchImpl: (async () => json({}, 429, { 'retry-after': '1' })) as unknown as typeof fetch, sleep: async () => {} }),
    /rate limit/,
  )
})

test('waitMsFromHeaders: exhausted window waits for reset; healthy window does not', () => {
  assert.equal(waitMsFromHeaders(new Headers({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-in': '2' }), true), 2250)
  assert.equal(waitMsFromHeaders(new Headers({ 'x-ratelimit-remaining': '10', 'x-ratelimit-reset-in': '2' }), true), 0)
})

// ---- service + endpoint against the DB ----
test('popularTracksForArtist: manual first, then by count; unflagged low counts and manual-off excluded', async () => {
  const ar = await createArtist('order-ar'); const al = await createAlbum('order-al', ar.id)
  const top = await createTrack('order-top', al.id, ar.id)      // 1000
  const mid = await createTrack('order-mid', al.id, ar.id)      // 300 (>=25%)
  const low = await createTrack('order-low', al.id, ar.id)      // 200 (<25%)
  const flagged = await createTrack('order-flagged', al.id, ar.id) // manual true, no count
  const off = await createTrack('order-off', al.id, ar.id)      // manual false, 900
  const noCount = await createTrack('order-nocount', al.id, ar.id)
  await setPop(top.id, null, 1000); await setPop(mid.id, null, 300); await setPop(low.id, null, 200)
  await setPop(flagged.id, true, null); await setPop(off.id, false, 900); await setPop(noCount.id, null, null)
  const ids = (await popularTracksForArtist(ar.id)).map((r) => r.id)
  assert.deepEqual(ids, [flagged.id, top.id, mid.id])
})

test('artist with no counts or flags has no popular tracks', async () => {
  const ar = await createArtist('none-ar'); const al = await createAlbum('none-al', ar.id)
  const t = await createTrack('none-t', al.id, ar.id)
  assert.equal(await hasPopularTracks(ar.id), false)
  await setPop(t.id, null, null)
  assert.equal(await hasPopularTracks(ar.id), false)
})

test('duplicates of one recording keep the non-compilation copy, then the lowest track id', async () => {
  const ar = await createArtist('dedupe-ar')
  const studio = await createAlbum('dedupe-studio', ar.id)
  const comp = await createAlbum('dedupe-comp', ar.id)
  await db.updateTable('albums').set({ is_compilation: true }).where('id', '=', comp.id).execute()
  const mf = await createMediaFile('dedupe-mf')
  await db.updateTable('media_files').set({ musicbrainz_recording_id: 'dedupe-rec' }).where('id', '=', mf.id).execute()
  const onComp = await createTrack('dedupe-a', comp.id, ar.id, mf.id)   // lowest id but compilation
  const studio1 = await createTrack('dedupe-b', studio.id, ar.id, mf.id)
  const studio2 = await createTrack('dedupe-c', studio.id, ar.id, mf.id)
  for (const t of [onComp, studio1, studio2]) await setPop(t.id, null, 100)
  assert.deepEqual((await popularTracksForArtist(ar.id)).map((r) => r.id), [studio1.id])
  // only compilation copies left: lowest id
  await db.deleteFrom('track_popularity').where('track_id', '=', studio1.id).execute()
  await db.deleteFrom('track_popularity').where('track_id', '=', studio2.id).execute()
  assert.deepEqual((await popularTracksForArtist(ar.id)).map((r) => r.id), [onComp.id])
})

test('alias tracks count for the main artist, and the count threshold spans both', async () => {
  const main = await createArtist('alias-main'); const alias = await createArtist('alias-alias')
  await setAliasOf(alias.id, main.id)
  const mAl = await createAlbum('alias-main-al', main.id); const aAl = await createAlbum('alias-alias-al', alias.id)
  const m = await createTrack('alias-m', mAl.id, main.id); const a = await createTrack('alias-a', aAl.id, alias.id)
  const small = await createTrack('alias-small', mAl.id, main.id)
  await setPop(m.id, null, 100); await setPop(a.id, null, 1000); await setPop(small.id, null, 200)
  // The alias's 1000 sets the max (250 threshold): a is popular, m (100) and small (200) are not.
  assert.deepEqual((await popularTracksForArtist(main.id)).map((r) => r.id), [a.id])
  await db.updateTable('track_popularity').set({ manual: true }).where('track_id', '=', m.id).execute()
  assert.deepEqual((await popularTracksForArtist(main.id)).map((r) => r.id), [m.id, a.id])
})

test('GET /artist/:id/tracks/top returns the track shape, in order, and 404s for unknown artists', async () => {
  const ar = await createArtist('http-ar'); const al = await createAlbum('http-al', ar.id)
  const a = await createTrack('http-a', al.id, ar.id); const b = await createTrack('http-b', al.id, ar.id)
  await setPop(a.id, null, 500); await setPop(b.id, true, null)
  const res = await app.request(`/artist/${ar.id}/tracks/top`)
  assert.equal(res.status, 200)
  const { tracks } = await res.json() as any
  assert.deepEqual(tracks.map((t: any) => t.id), [b.id, a.id])
  assert.equal(tracks[0].album.id, al.id)
  assert.equal(tracks[0].artist.id, ar.id)
  assert.ok(tracks[0].url.endsWith(`/stream/${b.id}`))
  assert.equal((await app.request('/artist/999999999/tracks/top')).status, 404)
  assert.equal((await app.request('/artist/abc/tracks/top')).status, 404)
})

test('GET /artist/:id reports has_popular_tracks from the same rule', async () => {
  const ar = await createArtist('detail-ar'); const al = await createAlbum('detail-al', ar.id)
  const t = await createTrack('detail-t', al.id, ar.id)
  assert.equal(((await (await app.request(`/artist/${ar.id}`)).json()) as any).has_popular_tracks, false)
  await setPop(t.id, true, null)
  assert.equal(((await (await app.request(`/artist/${ar.id}`)).json()) as any).has_popular_tracks, true)
})

test('PUT /admin/track/:id/popularity sets, flips and clears the manual flag; validates input', async () => {
  const ar = await createArtist('put-ar'); const al = await createAlbum('put-al', ar.id)
  const t = await createTrack('put-t', al.id, ar.id)
  const put = (id: number | string, body: unknown) =>
    app.request(`/admin/track/${id}/popularity`, { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
  assert.equal(((await (await put(t.id, { manual: true })).json()) as any).manual, true)
  assert.equal(((await (await put(t.id, { manual: false })).json()) as any).manual, false)
  assert.equal(((await (await put(t.id, { manual: null })).json()) as any).manual, null)
  assert.equal((await put(t.id, { manual: 'yes' })).status, 400)
  assert.equal((await put(999999999, { manual: true })).status, 404)
  const detail = await (await app.request(`/admin/track/${t.id}`)).json() as any
  assert.equal(detail.popularity.manual, null)
})

test('tracks credited to another artist on a collaborator album do not raise this artist\'s max', async () => {
  const a = await createArtist('collab-a'); const b = await createArtist('collab-b')
  const bAl = await createAlbum('collab-b-al', b.id)
  await db.insertInto('artist_albums').values({ artist_id: a.id, album_id: bAl.id, role: 'collaborator', order: 1 } as any).execute()
  const aAl = await createAlbum('collab-a-al', a.id)
  const mine = await createTrack('collab-mine', aAl.id, a.id)
  const theirs = await createTrack('collab-theirs', bAl.id, b.id)
  await setPop(mine.id, null, 20000); await setPop(theirs.id, null, 1000000)
  assert.deepEqual((await popularTracksForArtist(a.id)).map((r) => r.id), [mine.id])
})

test('a flagged copy that loses the dedupe still sorts the surviving copy as flagged', async () => {
  const ar = await createArtist('flagsurv-ar')
  const studio = await createAlbum('flagsurv-studio', ar.id); const comp = await createAlbum('flagsurv-comp', ar.id)
  await db.updateTable('albums').set({ is_compilation: true }).where('id', '=', comp.id).execute()
  const mf = await createMediaFile('flagsurv-mf')
  const big = await createTrack('flagsurv-big', studio.id, ar.id)
  const studioCopy = await createTrack('flagsurv-studio-copy', studio.id, ar.id, mf.id)
  const compCopy = await createTrack('flagsurv-comp-copy', comp.id, ar.id, mf.id)
  await setPop(big.id, null, 1000); await setPop(studioCopy.id, null, 300); await setPop(compCopy.id, true, null)
  assert.deepEqual((await popularTracksForArtist(ar.id)).map((r) => r.id), [studioCopy.id, big.id])
})

test('hasPopularTracks returns false instead of throwing when the lookup fails', async () => {
  assert.equal(await hasPopularTracks(1, async () => { throw new Error('relation "track_popularity" does not exist') }), false)
  assert.equal(await hasPopularTracks(1, async () => [1]), true)
})

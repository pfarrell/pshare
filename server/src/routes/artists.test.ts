// server/src/routes/artists.test.ts
import 'dotenv/config'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import artists from './artists.js'
import { createArtist, createAlbum, createTrack, createTag, tagArtist, createProfile, cleanupFixtures, fixtureName } from '../test/fixtures.js'
import { db } from '../db/database.js'

after(cleanupFixtures)

const appWithUser = (user: any = { id: 1, admin: false }) => {
  const app = new Hono()
  app.use('*', async (c, next) => { if (user) c.set('user' as never, user as never); await next() })
  app.route('/artists', artists)
  return app
}

test('GET /artists/random?profileId= only returns artists tagged with one of the profile\'s tags', async () => {
  const matching = await createArtist('random-profile-matching')
  const nonMatching = await createArtist('random-profile-nonmatching')
  await db.updateTable('artists').set({ image_path: '/fixture.jpg' }).where('id', 'in', [matching.id, nonMatching.id]).execute()
  await createAlbum('random-profile-matching-album', matching.id)
  await createAlbum('random-profile-nonmatching-album', nonMatching.id)
  const tag = await createTag('random-profile-tag')
  await tagArtist(matching.id, tag.id)

  const profile = await createProfile('random-profile', [tag.id])

  const res = await appWithUser().request(`/artists/random?size=50&profileId=${profile.id}`)
  const body = await res.json()
  const ids = body.map((a: any) => a.id)

  assert.ok(ids.includes(matching.id))
  assert.equal(ids.includes(nonMatching.id), false)
})

test('GET /artists/random?profileId= for a nonexistent profile returns no artists', async () => {
  const res = await appWithUser().request('/artists/random?size=50&profileId=999999999')
  const body = await res.json()
  assert.deepEqual(body, [])
})

test('GET /artists/random?profileId= with a non-numeric value returns no artists, not a 500', async () => {
  // A NaN profileId used to reach Postgres as an integer bind and throw.
  const res = await appWithUser().request('/artists/random?size=50&profileId=not-a-number')
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), [])
})

test('GET /artists/:id lists an album in appears_on when the artist has a stray primary credit on someone else\'s album', async () => {
  const various = await createArtist('appears-various')
  const member = await createArtist('appears-member')
  const album = await createAlbum('appears-comp', various.id)
  await db.insertInto('artist_albums').values({ artist_id: member.id, album_id: album.id, role: 'primary' }).execute()

  const res = await appWithUser().request(`/artists/${member.id}`)
  const body = await res.json()
  assert.ok(body.appears_on.some((a: any) => a.id === album.id))
})

test('GET /artists/:id albums: own and collaborator albums with approved tracks, once each, nothing else', async () => {
  const artist = await createArtist('disco-artist')
  const other = await createArtist('disco-other')
  const own = await createAlbum('disco-own', artist.id)
  const collab = await createAlbum('disco-collab', other.id)
  const hidden = await createAlbum('disco-unapproved-only', artist.id)
  const empty = await createAlbum('disco-no-tracks', artist.id)
  const unrelated = await createAlbum('disco-unrelated', other.id)
  await db.insertInto('artist_albums').values({ artist_id: artist.id, album_id: collab.id, role: 'collaborator' }).execute()

  // several approved tracks on one album must still yield one album row
  for (const n of [1, 2, 3]) await createTrack(`disco-own-${n}`, own.id, artist.id)
  await createTrack('disco-collab-1', collab.id, other.id)
  await createTrack('disco-unrelated-1', unrelated.id, other.id)
  const unapproved = await createTrack('disco-unapproved-1', hidden.id, artist.id)
  await db.updateTable('tracks').set({ approved: false }).where('id', '=', unapproved.id).execute()

  const res = await appWithUser().request(`/artists/${artist.id}`)
  assert.equal(res.status, 200)
  const body = await res.json()
  const ids = body.albums.map((a: any) => a.id)

  assert.deepEqual([...ids].sort((a, b) => a - b), [own.id, collab.id].sort((a, b) => a - b))
  assert.equal(body.albums.find((a: any) => a.id === own.id).track_count, 3)
  assert.equal(ids.includes(hidden.id) || ids.includes(empty.id) || ids.includes(unrelated.id), false)
})

test('GET /artists/:id albums carry added_order = newest approved track id', async () => {
  const artist = await createArtist('added-order-artist')
  const a = await createAlbum('added-order-a', artist.id)
  const b = await createAlbum('added-order-b', artist.id)
  await createTrack('added-order-a-1', a.id, artist.id)
  const t2 = await createTrack('added-order-b-1', b.id, artist.id)
  const t3 = await createTrack('added-order-a-2', a.id, artist.id)
  const t4 = await createTrack('added-order-b-unapproved', b.id, artist.id)
  await db.updateTable('tracks').set({ approved: false }).where('id', '=', t4.id).execute()

  const res = await appWithUser().request(`/artists/${artist.id}`)
  const body = await res.json()
  assert.equal(body.albums.find((x: any) => x.id === a.id).added_order, t3.id)
  assert.equal(body.albums.find((x: any) => x.id === b.id).added_order, t2.id)
})

test('POST /artists/:id/tracks/random draws from own and collaborator albums only', async () => {
  const artist = await createArtist('shuffle-artist')
  const other = await createArtist('shuffle-other')
  const own = await createAlbum('shuffle-own', artist.id)
  const collab = await createAlbum('shuffle-collab', other.id)
  const unrelated = await createAlbum('shuffle-unrelated', other.id)
  await db.insertInto('artist_albums').values({ artist_id: artist.id, album_id: collab.id, role: 'collaborator' }).execute()
  const t1 = await createTrack('shuffle-own-1', own.id, artist.id)
  const t2 = await createTrack('shuffle-collab-1', collab.id, other.id)
  const t3 = await createTrack('shuffle-unrelated-1', unrelated.id, other.id)

  const res = await appWithUser().request(`/artists/${artist.id}/tracks/random`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ limit: 50 }),
  })
  const ids = (await res.json()).tracks.map((t: any) => t.id)

  assert.deepEqual([...ids].sort((a, b) => a - b), [t1.id, t2.id].sort((a, b) => a - b))
  assert.equal(ids.includes(t3.id), false)
})

const shuffled = async (artistId: number, body: Record<string, unknown> = { limit: 50 }) => {
  const res = await appWithUser().request(`/artists/${artistId}/tracks/random`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return ((await res.json()).tracks as any[]).map((t) => t.id).sort((a, b) => a - b)
}

// An artist whose only songs are on someone else's compilation (#112).
async function compilationOnly(label: string) {
  const artist = await createArtist(`${label}-artist`)
  const various = await createArtist(`${label}-various`)
  const compilation = await createAlbum(`${label}-comp`, various.id)
  await db.updateTable('albums').set({ is_compilation: true }).where('id', '=', compilation.id).execute()
  const track = await createTrack(`${label}-track`, compilation.id, artist.id)
  await createTrack(`${label}-someone-else`, compilation.id, various.id)
  return { artist, compilation, track }
}

test('POST /artists/:id/tracks/random plays an artist who has only compilation tracks', async () => {
  const { artist, compilation, track } = await compilationOnly('shuffle-comp-only')
  const hidden = await createTrack('shuffle-comp-only-unapproved', compilation.id, artist.id)
  await db.updateTable('tracks').set({ approved: false }).where('id', '=', hidden.id).execute()

  assert.deepEqual(await shuffled(artist.id), [track.id])
  assert.deepEqual(await shuffled(artist.id, { excludeTrackIds: [track.id] }), [])
})

test('POST /artists/:id/tracks/random plays both for an artist with only _Singles and compilation tracks', async () => {
  const { artist, track } = await compilationOnly('shuffle-singles-comp')
  const singles = await createAlbum('shuffle-singles-comp-singles', artist.id)
  await db.updateTable('albums').set({ title: '_Singles' }).where('id', '=', singles.id).execute()
  const single = await createTrack('shuffle-singles-comp-single', singles.id, artist.id)

  try {
    assert.deepEqual(await shuffled(artist.id), [track.id, single.id].sort((a, b) => a - b))
  } finally {
    // cleanupFixtures finds albums by their fixture name.
    await db.updateTable('albums').set({ title: fixtureName('shuffle-singles-comp-singles') }).where('id', '=', singles.id).execute()
  }
})

test('POST /artists/:id/tracks/random leaves guest tracks out for an artist with an album of their own', async () => {
  const { artist } = await compilationOnly('shuffle-own-and-guest')
  const own = await createAlbum('shuffle-own-and-guest-own', artist.id)
  const ownTrack = await createTrack('shuffle-own-and-guest-own-track', own.id, artist.id)

  assert.deepEqual(await shuffled(artist.id), [ownTrack.id])
  // Even once that album's tracks are all excluded.
  assert.deepEqual(await shuffled(artist.id, { excludeTrackIds: [ownTrack.id] }), [])
})

test('POST /artists/:main/tracks/random plays an alias\'s compilation tracks when neither has an album', async () => {
  const main = await createArtist('shuffle-alias-comp-main')
  const { artist: alias, track } = await compilationOnly('shuffle-alias-comp')
  await db.updateTable('artists').set({ alias_of_artist_id: main.id }).where('id', '=', alias.id).execute()

  assert.deepEqual(await shuffled(main.id), [track.id])
})

test('POST /artists/:id/tracks/random leaves guest tracks out for an artist with a collaborator album', async () => {
  const { artist } = await compilationOnly('shuffle-collab-and-guest')
  const other = await createArtist('shuffle-collab-and-guest-other')
  const collab = await createAlbum('shuffle-collab-and-guest-album', other.id)
  await db.insertInto('artist_albums').values({ artist_id: artist.id, album_id: collab.id, role: 'collaborator' }).execute()
  const collabTrack = await createTrack('shuffle-collab-and-guest-track', collab.id, other.id)

  assert.deepEqual(await shuffled(artist.id), [collabTrack.id])
})

// --- aliases -------------------------------------------------------------

async function aliasFixture(label: string) {
  const main = await createArtist(`${label}-main`)
  const aliasA = await createArtist(`${label}-aliasA`)
  const aliasB = await createArtist(`${label}-aliasB`)
  await db.updateTable('artists').set({ alias_of_artist_id: main.id }).where('id', 'in', [aliasA.id, aliasB.id]).execute()
  const mainAlbum = await createAlbum(`${label}-main-album`, main.id)
  const albumA = await createAlbum(`${label}-a-album`, aliasA.id)
  const albumB = await createAlbum(`${label}-b-album`, aliasB.id)
  await createTrack(`${label}-main-t`, mainAlbum.id, main.id)
  await createTrack(`${label}-a-t`, albumA.id, aliasA.id)
  await createTrack(`${label}-b-t`, albumB.id, aliasB.id)
  return { main, aliasA, aliasB, mainAlbum, albumA, albumB }
}

const getArtist = async (id: number) => (await appWithUser().request(`/artists/${id}`)).json() as Promise<any>

test('GET main: albums include alias albums, each with artist.id = its alias', async () => {
  const f = await aliasFixture('al1')
  const body = await getArtist(f.main.id)
  const byId = new Map<number, any>(body.albums.map((a: any) => [a.id, a]))
  assert.equal(byId.get(f.mainAlbum.id).artist.id, f.main.id)
  assert.equal(byId.get(f.albumA.id).artist.id, f.aliasA.id)
  assert.equal(byId.get(f.albumB.id).artist.id, f.aliasB.id)
  assert.deepEqual(body.aliases, [
    { id: f.aliasA.id, name: f.aliasA.name },
    { id: f.aliasB.id, name: f.aliasB.name },
  ])
  assert.equal(body.alias_of, null)
})

test('GET main: singles include an alias\'s _Singles tracks', async () => {
  const f = await aliasFixture('al2')
  const sa = await db.insertInto('albums').values({ title: '_Singles', artist_id: f.aliasA.id }).returningAll().executeTakeFirstOrThrow()
  try {
    const t = await createTrack('al2-single', sa.id, f.aliasA.id)
    const body = await getArtist(f.main.id)
    assert.ok(body.singles.some((s: any) => s.id === t.id))
  } finally {
    await db.deleteFrom('tracks').where('album_id', '=', sa.id).execute()
    await db.deleteFrom('albums').where('id', '=', sa.id).execute()
  }
})

test('GET alias: alias_of is the main, albums are the alias\'s own only', async () => {
  const f = await aliasFixture('al3')
  const body = await getArtist(f.aliasA.id)
  assert.deepEqual(body.alias_of, { id: f.main.id, name: f.main.name })
  assert.deepEqual(body.aliases, [])
  assert.deepEqual(body.albums.map((a: any) => a.id), [f.albumA.id])
})

test('GET main: an alias\'s member relation yields a group_albums section', async () => {
  const f = await aliasFixture('al4')
  const group = await createArtist('al4-group')
  const groupAlbum = await createAlbum('al4-group-album', group.id)
  await createTrack('al4-group-t', groupAlbum.id, group.id)
  await db.insertInto('artist_relations')
    .values({ artist_id: group.id, related_artist_id: f.aliasA.id, kind: 'member' } as any).execute()
  const body = await getArtist(f.main.id)
  const section = body.group_albums.find((g: any) => g.group.id === group.id)
  assert.ok(section)
  assert.ok(section.albums.some((a: any) => a.id === groupAlbum.id))
})

test('GET main: album credited to main and featuring an alias appears in albums, not appears_on', async () => {
  const f = await aliasFixture('al5')
  await db.insertInto('artist_albums').values({ artist_id: f.aliasA.id, album_id: f.mainAlbum.id, role: 'featured' }).execute()
  await createTrack('al5-feat', f.mainAlbum.id, f.aliasA.id)
  const body = await getArtist(f.main.id)
  assert.ok(body.albums.some((a: any) => a.id === f.mainAlbum.id))
  assert.equal(body.appears_on.some((a: any) => a.id === f.mainAlbum.id), false)
})

test('GET main: a third-party album featuring both aliases appears once in appears_on', async () => {
  const f = await aliasFixture('al6')
  const other = await createArtist('al6-other')
  const third = await createAlbum('al6-third', other.id)
  await createTrack('al6-third-t', third.id, other.id)
  await db.insertInto('artist_albums').values([
    { artist_id: f.aliasA.id, album_id: third.id, role: 'featured' },
    { artist_id: f.aliasB.id, album_id: third.id, role: 'featured' },
  ]).execute()
  const body = await getArtist(f.main.id)
  assert.equal(body.appears_on.filter((a: any) => a.id === third.id).length, 1)
})

test('GET artist with no aliases: alias_of null, aliases []', async () => {
  const solo = await createArtist('al7-solo')
  const body = await getArtist(solo.id)
  assert.equal(body.alias_of, null)
  assert.deepEqual(body.aliases, [])
})

test('GET main: a third-party album both aliases performed on appears once in performances', async () => {
  const f = await aliasFixture('al8')
  const other = await createArtist('al8-other')
  const third = await createAlbum('al8-third', other.id)
  await createTrack('al8-third-t', third.id, other.id)
  await db.insertInto('artist_albums').values([
    { artist_id: f.aliasA.id, album_id: third.id, role: 'performer' },
    { artist_id: f.aliasB.id, album_id: third.id, role: 'performer' },
  ]).execute()
  const body = await getArtist(f.main.id)
  assert.equal(body.performances.filter((a: any) => a.id === third.id).length, 1)
})

test('POST /artists/:main/tracks/random returns alias tracks', async () => {
  const main = await createArtist('shufal-main')
  const alias = await createArtist('shufal-alias')
  await db.updateTable('artists').set({ alias_of_artist_id: main.id }).where('id', '=', alias.id).execute()
  const album = await createAlbum('shufal-album', alias.id)
  const t1 = await createTrack('shufal-1', album.id, alias.id)
  const t2 = await createTrack('shufal-2', album.id, alias.id)
  const res = await appWithUser().request(`/artists/${main.id}/tracks/random`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ limit: 10 }),
  })
  const ids = (await res.json()).tracks.map((t: any) => t.id)
  assert.ok(ids.includes(t1.id) && ids.includes(t2.id))
})

async function randomAliasFixture(label: string, mainHasAlbum: boolean) {
  const main = await createArtist(`${label}-main`)
  const alias = await createArtist(`${label}-alias`)
  await db.updateTable('artists').set({ alias_of_artist_id: main.id }).where('id', '=', alias.id).execute()
  await db.updateTable('artists').set({ image_path: '/fixture.jpg' }).where('id', 'in', [main.id, alias.id]).execute()
  if (mainHasAlbum) await createAlbum(`${label}-main-album`, main.id)
  await createAlbum(`${label}-alias-album`, alias.id)
  const tag = await createTag(`${label}-tag`)
  await tagArtist(main.id, tag.id)
  await tagArtist(alias.id, tag.id)
  const profile = await createProfile(label, [tag.id])
  return { main, alias, profile }
}

test('GET /artists/random excludes aliases', async () => {
  const f = await randomAliasFixture('rnd-excl', true)
  const body = await (await appWithUser().request(`/artists/random?size=200&profileId=${f.profile.id}`)).json()
  const ids = body.map((a: any) => a.id)
  assert.ok(ids.includes(f.main.id))
  assert.equal(ids.includes(f.alias.id), false)
})

test('GET /artists/random includes a main whose only albums are an alias\'s', async () => {
  const f = await randomAliasFixture('rnd-incl', false)
  const body = await (await appWithUser().request(`/artists/random?size=200&profileId=${f.profile.id}`)).json()
  const ids = body.map((a: any) => a.id)
  assert.ok(ids.includes(f.main.id))
  assert.equal(ids.includes(f.alias.id), false)
})

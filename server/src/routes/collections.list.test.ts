import 'dotenv/config'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import collectionsRouter from './collections.js'
import { db } from '../db/database.js'
import { fixtureName, createArtist, createAlbum, createCollection, createTag, createProfile, tagAlbum, tagCollection, addAlbumToCollection, cleanupFixtures } from '../test/fixtures.js'

after(cleanupFixtures)

// GET /collections has no requireAuth of its own — index.ts's protectedApp
// wrapper gates it — so a bare mount is enough here.
const app = () => {
  const a = new Hono()
  a.route('/', collectionsRouter)
  return a
}

test('GET /?profileId= lists collections tagged directly or containing a matching album', async () => {
  const tag = await createTag('list-co-tag')
  const profile = await createProfile('list-co-profile', [tag.id])
  const artist = await createArtist('list-co-artist')
  const taggedAlbum = await createAlbum('list-co-tagged-album', artist.id)
  const plainAlbum = await createAlbum('list-co-plain-album', artist.id)
  await tagAlbum(taggedAlbum.id, tag.id)

  const direct = await createCollection('list-co-direct')
  await tagCollection(direct.id, tag.id)
  const viaAlbum = await createCollection('list-co-viaalbum')
  await addAlbumToCollection(viaAlbum.id, plainAlbum.id)
  await addAlbumToCollection(viaAlbum.id, taggedAlbum.id)
  const noMatch = await createCollection('list-co-nomatch')
  await addAlbumToCollection(noMatch.id, plainAlbum.id)

  const res = await app().request(`/?profileId=${profile.id}`)
  assert.equal(res.status, 200)
  const body = await res.json() as any[]
  assert.ok(body.some((c) => c.id === direct.id))
  // Visibility only — a matching collection still reports all of its albums.
  assert.equal(body.find((c) => c.id === viaAlbum.id)?.album_count, 2)
  assert.equal(body.some((c) => c.id === noMatch.id), false)

  const unfiltered = await (await app().request('/')).json() as any[]
  assert.ok(unfiltered.some((c) => c.id === noMatch.id))
})

test('GET /?profileId= for an unknown or garbage profile lists nothing', async () => {
  await createCollection('list-co-unknown')
  for (const profileId of ['999999999', 'abc']) {
    const res = await app().request(`/?profileId=${profileId}`)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), [])
  }
})

// --- includeLargeAlbums: compilations with more than 49 approved tracks ---

async function bigAlbum(label: string, approved: number, { compilation = true, unapproved = 0 } = {}) {
  const artist = await createArtist(`${label}-artist`)
  const album = await createAlbum(label, artist.id)
  if (compilation) await db.updateTable('albums').set({ is_compilation: true }).where('id', '=', album.id).execute()
  const rows = [
    ...Array.from({ length: approved }, (_, i) => ({ title: fixtureName(`${label}-t${i}`), album_id: album.id, artist_id: artist.id, approved: true })),
    ...Array.from({ length: unapproved }, (_, i) => ({ title: fixtureName(`${label}-u${i}`), album_id: album.id, artist_id: artist.id, approved: false })),
  ]
  if (rows.length) await db.insertInto('tracks').values(rows).execute()
  return album
}

test('includeLargeAlbums lists compilations with more than 49 approved tracks', async () => {
  const fifty = await bigAlbum('lc-fifty', 50)
  const fortyNine = await bigAlbum('lc-49', 49)
  const withUnapproved = await bigAlbum('lc-49u', 49, { unapproved: 5 })
  const notCompilation = await bigAlbum('lc-notcomp', 60, { compilation: false })
  const coll = await createCollection('lc-coll')

  const body = await (await app().request('/?includeLargeAlbums=1')).json() as any[]
  const albumEntry = body.find((e) => e.kind === 'album' && e.id === fifty.id)
  assert.ok(albumEntry)
  assert.equal(albumEntry.track_count, 50)
  assert.equal(albumEntry.name, fifty.title)
  for (const a of [fortyNine, withUnapproved, notCompilation]) {
    assert.equal(body.some((e) => e.kind === 'album' && e.id === a.id), false)
  }
  assert.equal(body.find((e) => e.id === coll.id && e.kind === 'collection')?.name, coll.name)
})

test('without includeLargeAlbums the response is unchanged', async () => {
  const fifty = await bigAlbum('lc-noflag', 50)
  await createCollection('lc-noflag-coll')
  const body = await (await app().request('/')).json() as any[]
  assert.equal(body.some((e) => e.name === fifty.title), false)
  assert.equal(body.some((e) => 'kind' in e), false)
})

test('includeLargeAlbums sorts albums and collections together by name, ignoring case', async () => {
  // Uppercase name must sort AFTER the lowercase one — a plain codepoint sort
  // would put 'L' (76) before 'l' (108) and fail this.
  const coll = await createCollection('lc-a')
  const album = await bigAlbum('LC-B', 50)
  const body = await (await app().request('/?includeLargeAlbums=1')).json() as any[]
  const ai = body.findIndex((e) => e.kind === 'album' && e.id === album.id)
  const ci = body.findIndex((e) => e.kind === 'collection' && e.id === coll.id)
  assert.ok(ai >= 0 && ci >= 0)
  assert.ok(ci < ai)
})

test('includeLargeAlbums still returns albums when no collection matches the profile', async () => {
  const tag = await createTag('lc-prof-tag')
  const profile = await createProfile('lc-prof', [tag.id])
  const tagged = await bigAlbum('lc-prof-tagged', 50)
  const untagged = await bigAlbum('lc-prof-untagged', 50)
  await tagAlbum(tagged.id, tag.id)
  await createCollection('lc-prof-coll')

  const body = await (await app().request(`/?includeLargeAlbums=1&profileId=${profile.id}`)).json() as any[]
  assert.ok(body.some((e) => e.kind === 'album' && e.id === tagged.id))
  assert.equal(body.some((e) => e.kind === 'album' && e.id === untagged.id), false)
  assert.equal(body.some((e) => e.kind === 'collection'), false)
})

test('includeLargeAlbums tolerates a qualifying album with a null title', async () => {
  const album = await bigAlbum('lc-nulltitle', 50)
  await createCollection('lc-nulltitle-coll')
  await db.updateTable('albums').set({ title: null }).where('id', '=', album.id).execute()
  try {
    const res = await app().request('/?includeLargeAlbums=1')
    assert.equal(res.status, 200)
    const body = await res.json() as any[]
    assert.equal(body.find((e) => e.kind === 'album' && e.id === album.id)?.name, '')
  } finally {
    // cleanupFixtures finds albums by title prefix, so restore it.
    await db.updateTable('albums').set({ title: album.title }).where('id', '=', album.id).execute()
  }
})

test('includeLargeAlbums omits compilations that already belong to a collection', async () => {
  const member = await bigAlbum('lc-member', 50)
  const loose = await bigAlbum('lc-loose', 50)
  const coll = await createCollection('lc-member-coll')
  await addAlbumToCollection(coll.id, member.id)

  const body = await (await app().request('/?includeLargeAlbums=1')).json() as any[]
  assert.equal(body.some((e) => e.kind === 'album' && e.id === member.id), false)
  assert.ok(body.some((e) => e.kind === 'album' && e.id === loose.id))
  assert.ok(body.some((e) => e.kind === 'collection' && e.id === coll.id))
})

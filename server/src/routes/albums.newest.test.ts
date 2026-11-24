// server/src/routes/albums.newest.test.ts
import 'dotenv/config'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import albums from './albums.js'
import { createArtist, createAlbum, createTrack, createTag, tagAlbum, createProfile, cleanupFixtures } from '../test/fixtures.js'
import { db } from '../db/database.js'

after(cleanupFixtures)

const appWithUser = (user: any = { id: 1, admin: false }) => {
  const app = new Hono()
  app.use('*', async (c, next) => { if (user) c.set('user' as never, user as never); await next() })
  app.route('/albums', albums)
  return app
}

// Fixture albums are tagged with a fresh profile tag so the dev DB's own albums stay out of the results.
const setup = async (label: string) => {
  const artist = await createArtist(`${label}-artist`)
  const tag = await createTag(`${label}-tag`)
  const profile = await createProfile(`${label}-profile`, [tag.id])
  const album = async (name: string) => {
    const a = await createAlbum(name, artist.id)
    await tagAlbum(a.id, tag.id)
    return a
  }
  return { artist, tag, profile, album }
}

const get = async (qs: string) => {
  const res = await appWithUser().request(`/albums/newest?${qs}`)
  assert.equal(res.status, 200)
  return res.json() as Promise<any[]>
}

test('GET /albums/newest orders albums by their newest approved track', async () => {
  const { artist, profile, album } = await setup('newest-order')
  const older = await album('newest-order-older')
  const newer = await album('newest-order-newer')
  await createTrack('newest-order-older-1', older.id, artist.id)
  await createTrack('newest-order-newer-1', newer.id, artist.id)
  await createTrack('newest-order-older-2', older.id, artist.id) // older album just got a new track

  const body = await get(`profileId=${profile.id}`)
  assert.deepEqual(body.map((a) => a.id), [older.id, newer.id])
  assert.equal(body[0].artist.id, artist.id)
  assert.equal(body[0].track_count, 2)
  assert.equal(typeof body[0].added_order, 'number')
})

test('GET /albums/newest leaves out unapproved-only and _Singles albums', async () => {
  const { artist, tag, profile, album } = await setup('newest-exclude')
  const kept = await album('newest-exclude-kept')
  const unapproved = await album('newest-exclude-unapproved')
  const singles = await createAlbum('newest-exclude-singles', artist.id)
  await db.updateTable('albums').set({ title: '_Singles' }).where('id', '=', singles.id).execute()
  await tagAlbum(singles.id, tag.id)
  await createTrack('newest-exclude-kept-1', kept.id, artist.id)
  const t = await createTrack('newest-exclude-unapproved-1', unapproved.id, artist.id)
  await db.updateTable('tracks').set({ approved: false }).where('id', '=', t.id).execute()
  await createTrack('newest-exclude-singles-1', singles.id, artist.id)

  try {
    const body = await get(`profileId=${profile.id}`)
    assert.deepEqual(body.map((a) => a.id), [kept.id])
  } finally {
    // cleanupFixtures finds albums by their fixture-prefixed title
    await db.updateTable('albums').set({ title: singles.title }).where('id', '=', singles.id).execute()
  }
})

test('GET /albums/newest pages with size and offset', async () => {
  const { artist, profile, album } = await setup('newest-page')
  const a = await album('newest-page-a')
  const b = await album('newest-page-b')
  await createTrack('newest-page-a-1', a.id, artist.id)
  await createTrack('newest-page-b-1', b.id, artist.id)

  const both = await get(`profileId=${profile.id}&size=2`)
  const second = await get(`profileId=${profile.id}&size=1&offset=1`)
  assert.deepEqual(second.map((x) => x.id), [both[1].id])
  const junk = await get(`profileId=${profile.id}&size=2&offset=abc`)
  assert.deepEqual(junk.map((x) => x.id), both.map((x) => x.id))
})

test('GET /albums/newest for a nonexistent profile is an empty list', async () => {
  assert.deepEqual(await get('profileId=999999999'), [])
})

test('GET /albums/newest requires a login', async () => {
  const res = await appWithUser(null).request('/albums/newest')
  assert.equal(res.status, 401)
})

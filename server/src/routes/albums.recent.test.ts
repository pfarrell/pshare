// server/src/routes/albums.recent.test.ts
import 'dotenv/config'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import albums from './albums.js'
import { createArtist, createAlbum, createTrack, createLog, createTag, tagAlbum, createProfile, cleanupFixtures } from '../test/fixtures.js'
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
  const played = async (name: string, ...playedAt: Date[]) => {
    const album = await createAlbum(name, artist.id)
    await db.updateTable('albums').set({ image_path: '/fixture.jpg' }).where('id', '=', album.id).execute()
    await tagAlbum(album.id, tag.id)
    const track = await createTrack(`${name}-track`, album.id, artist.id)
    for (const at of playedAt) await createLog(album.id, track.id, artist.id, at)
    return album
  }
  return { artist, profile, played }
}

const get = async (qs: string) => {
  const res = await appWithUser().request(`/albums/recent?${qs}`)
  assert.equal(res.status, 200)
  return res.json() as Promise<any[]>
}

const ago = (days: number) => new Date(Date.now() - days * 86400000)

test('GET /albums/recent without offset lists each album once, latest play first, in the same shape', async () => {
  const { artist, profile, played } = await setup('recent-route-shape')
  const first = await played('recent-route-shape-a', ago(3), ago(2))
  const second = await played('recent-route-shape-b', ago(1))

  const body = await get(`profileId=${profile.id}`)
  assert.deepEqual(body.map((a) => a.id), [second.id, first.id])
  assert.deepEqual(Object.keys(body[0]).sort(), ['artist', 'has_collaborators', 'id', 'image_path', 'last_played', 'title', 'track_count'])
  assert.equal(body[0].artist.id, artist.id)
  assert.equal(body[0].track_count, 1)
})

test('GET /albums/recent pages with offset, breaking ties by album id', async () => {
  const { profile, played } = await setup('recent-route-page')
  const at = ago(1)
  const tied = [
    await played('recent-route-page-a', at),
    await played('recent-route-page-b', at),
    await played('recent-route-page-c', at),
  ]
  const older = await played('recent-route-page-older', ago(2))
  const expected = [...tied.map((a) => a.id).reverse(), older.id]

  const pages = []
  for (let offset = 0; offset < 4; offset++) {
    pages.push(...await get(`profileId=${profile.id}&size=1&offset=${offset}`))
  }
  assert.deepEqual(pages.map((a) => a.id), expected)
  assert.deepEqual((await get(`profileId=${profile.id}&size=2&offset=2`)).map((a) => a.id), expected.slice(2))
  assert.deepEqual(await get(`profileId=${profile.id}&offset=4`), [])
  for (const junk of ['abc', '-3', '']) {
    assert.deepEqual((await get(`profileId=${profile.id}&offset=${junk}`)).map((a) => a.id), expected)
  }
})

test('GET /albums/recent requires a login', async () => {
  const res = await appWithUser(null).request('/albums/recent')
  assert.equal(res.status, 401)
})

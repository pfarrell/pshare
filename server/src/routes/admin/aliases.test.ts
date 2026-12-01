import 'dotenv/config'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import aliases from './aliases.js'
import { db } from '../../db/database.js'
import { createArtist, cleanupFixtures } from '../../test/fixtures.js'

after(cleanupFixtures)

const app = new Hono()
app.route('/', aliases)

const put = (id: number | string, body: unknown) =>
  app.request(`/artist/${id}/alias-of`, { method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
const aliasCol = async (id: number) =>
  (await db.selectFrom('artists').select('alias_of_artist_id').where('id', '=', id).executeTakeFirstOrThrow()).alias_of_artist_id

test('PUT alias-of links an artist to a main', async () => {
  const main = await createArtist('route-main')
  const alias = await createArtist('route-alias')
  const res = await put(alias.id, { alias_of_artist_id: main.id })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { success: true })
  assert.equal(await aliasCol(alias.id), main.id)
})

test('PUT alias-of null clears the link', async () => {
  const main = await createArtist('route-clear-main')
  const alias = await createArtist('route-clear-alias')
  await put(alias.id, { alias_of_artist_id: main.id })
  const res = await put(alias.id, { alias_of_artist_id: null })
  assert.equal(res.status, 200)
  assert.equal(await aliasCol(alias.id), null)
})

test('PUT alias-of rejects a chain with 400 naming the artist', async () => {
  const main = await createArtist('route-chain-main')
  const mid = await createArtist('route-chain-mid')
  const other = await createArtist('route-chain-other')
  await put(mid.id, { alias_of_artist_id: main.id })
  const res = await put(other.id, { alias_of_artist_id: mid.id })
  assert.equal(res.status, 400)
  assert.ok((await res.json()).error.includes(mid.name))
})

test('PUT alias-of returns 404 for a missing artist', async () => {
  const main = await createArtist('route-404-main')
  const res = await put(2147483000, { alias_of_artist_id: main.id })
  assert.equal(res.status, 404)
})

test('PUT alias-of returns 400 for a non-integer body or id', async () => {
  const alias = await createArtist('route-bad-alias')
  assert.equal((await put(alias.id, { alias_of_artist_id: 'x' })).status, 400)
  assert.equal((await put('abc', { alias_of_artist_id: null })).status, 400)
})

test('PUT alias-of returns 400 for a nonexistent main', async () => {
  const alias = await createArtist('route-nomain-alias')
  assert.equal((await put(alias.id, { alias_of_artist_id: 2147483000 })).status, 400)
})

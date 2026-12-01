import 'dotenv/config'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mergeArtistStubs } from './artists.js'
import { db } from '../../db/database.js'
import { createArtist, cleanupFixtures, fixtureName } from '../../test/fixtures.js'

after(cleanupFixtures)

const exists = async (id: number) =>
  !!(await db.selectFrom('artists').select('id').where('id', '=', id).executeTakeFirst())

test('mergeArtistStubs leaves a main with only alias albums, and its alias link, alone', async () => {
  const main = await createArtist('stub-main')
  const alias = await createArtist('stub-alias')
  await db.updateTable('artists').set({ alias_of_artist_id: main.id }).where('id', '=', alias.id).execute()
  const incoming = await createArtist('stub-incoming')
  // New name contains the main's name, so the stub query's LIKE clause matches it.
  await mergeArtistStubs(incoming.id, `${main.name} Jr`)

  assert.ok(await exists(main.id), 'main must not be merged away')
  assert.ok(await exists(alias.id), 'alias must not be merged away')
  const row = await db.selectFrom('artists').select('alias_of_artist_id').where('id', '=', alias.id).executeTakeFirstOrThrow()
  assert.equal(row.alias_of_artist_id, main.id)
})

test('mergeArtistStubs still merges a plain stub', async () => {
  const stub = await createArtist('stub-plain')
  const incoming = await createArtist('stub-plain-incoming')
  await mergeArtistStubs(incoming.id, `${stub.name} Jr`)
  assert.equal(await exists(stub.id), false)
  void fixtureName
})

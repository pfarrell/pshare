// server/src/services/artistAliases.test.ts
import 'dotenv/config'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { db } from '../db/database.js'
import { createArtist, cleanupFixtures } from '../test/fixtures.js'
import { aliasesOf, aliasOf, artistIdsWithAliases, setAliasOf, AliasValidationError } from './artistAliases.js'

after(cleanupFixtures)

test('setAliasOf links an alias and aliasesOf/aliasOf/artistIdsWithAliases see it', async () => {
  const main = await createArtist('alias-main')
  const alias = await createArtist('alias-alias')
  await setAliasOf(alias.id, main.id)
  assert.deepEqual(await aliasOf(alias.id), { id: main.id, name: main.name })
  assert.equal((await aliasesOf(main.id)).length, 1)
  assert.deepEqual(await artistIdsWithAliases(main.id), [main.id, alias.id])
})

test('setAliasOf(x, null) clears the link', async () => {
  const main = await createArtist('clear-main')
  const alias = await createArtist('clear-alias')
  await setAliasOf(alias.id, main.id)
  await setAliasOf(alias.id, null)
  assert.equal(await aliasOf(alias.id), null)
  assert.deepEqual(await aliasesOf(main.id), [])
})

test('rejects self', async () => {
  const a = await createArtist('self')
  await assert.rejects(setAliasOf(a.id, a.id), AliasValidationError)
})

test('rejects a main that is itself an alias', async () => {
  const a = await createArtist('chain-a')
  const b = await createArtist('chain-b')
  const c = await createArtist('chain-c')
  await setAliasOf(b.id, c.id)
  await assert.rejects(setAliasOf(a.id, b.id), (e: Error) => e instanceof AliasValidationError && e.message.includes(b.name))
})

test('rejects making an artist with aliases into an alias', async () => {
  const a = await createArtist('has-a')
  const b = await createArtist('has-b')
  const c = await createArtist('has-c')
  await setAliasOf(b.id, a.id)
  await assert.rejects(setAliasOf(a.id, c.id), (e: Error) => e instanceof AliasValidationError && e.message.includes(a.name))
})

test('rejects a nonexistent main', async () => {
  const a = await createArtist('nomain')
  await assert.rejects(setAliasOf(a.id, 999999999), AliasValidationError)
})

test('deleting the main clears the alias (ON DELETE SET NULL)', async () => {
  const main = await createArtist('del-main')
  const alias = await createArtist('del-alias')
  await setAliasOf(alias.id, main.id)
  await db.deleteFrom('artists').where('id', '=', main.id).execute()
  assert.equal(await aliasOf(alias.id), null)
})

test('artistIdsWithAliases for an artist with no aliases is [id]', async () => {
  const a = await createArtist('lonely')
  assert.deepEqual(await artistIdsWithAliases(a.id), [a.id])
})

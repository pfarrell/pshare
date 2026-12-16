// server/src/services/mbGenres.test.ts
import 'dotenv/config'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { db } from '../db/database.js'
import { planGenreMarks, applyGenreMarks, type MirrorGenres, type TagState } from './mbGenres.js'

const mirror: MirrorGenres = {
  genres: ['rock', 'hip hop'],
  aliases: [{ name: 'hip-hop', genre: 'hip hop' }, { name: 'Rock', genre: 'rock' }],
}
const tag = (id: number, name: string, is_genre = false, genre_name: string | null = null): TagState =>
  ({ id, name, is_genre, genre_name })

after(() => db.destroy())

test('marks genres and maps aliases to the canonical name', () => {
  const changes = planGenreMarks([tag(1, 'rock'), tag(2, 'hip-hop'), tag(3, 'seen live')], mirror)
  assert.deepEqual(changes.map(c => [c.id, c.is_genre, c.genre_name]), [[1, true, 'rock'], [2, true, 'hip hop']])
})

test('matching is case-insensitive', () => {
  assert.deepEqual(planGenreMarks([tag(1, 'HIP HOP')], mirror).map(c => c.genre_name), ['hip hop'])
})

test('is idempotent: already-correct rows produce no changes', () => {
  assert.deepEqual(planGenreMarks([tag(1, 'rock', true, 'rock'), tag(2, 'british')], mirror), [])
})

test('unmarks a tag that is no longer a genre, and re-maps a stale genre_name', () => {
  const changes = planGenreMarks([tag(1, 'old', true, 'old'), tag(2, 'hip-hop', true, 'hiphop')], mirror)
  assert.deepEqual(changes.map(c => [c.id, c.is_genre, c.genre_name]), [[1, false, null], [2, true, 'hip hop']])
})

test('applyGenreMarks writes the plan', async () => {
  const name = `__g83_apply_${process.pid}`
  const row = await db.insertInto('mb_tags').values({ name }).returning('id').executeTakeFirstOrThrow()
  try {
    await applyGenreMarks([{ id: row.id, name, is_genre: true, genre_name: 'rock' }])
    const after1 = await db.selectFrom('mb_tags').select(['is_genre', 'genre_name']).where('id', '=', row.id).executeTakeFirstOrThrow()
    assert.deepEqual(after1, { is_genre: true, genre_name: 'rock' })
  } finally {
    await db.deleteFrom('mb_tags').where('id', '=', row.id).execute()
  }
})

test('an alias shared by two genres maps to the first one', () => {
  const m: MirrorGenres = { genres: ['a', 'b'], aliases: [{ name: 'x', genre: 'a' }, { name: 'x', genre: 'b' }] }
  assert.deepEqual(planGenreMarks([tag(1, 'x')], m).map(c => c.genre_name), ['a'])
})

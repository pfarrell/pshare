#!/usr/bin/env tsx
// server/scripts/mark-mb-genres.ts
// Flags mb_tags rows that are MusicBrainz genres, using the local mirror's
// official `genre` and `genre_alias` tables (aliases map to the canonical
// genre name). Idempotent; a second run changes nothing.
//
// Newly captured tags default to is_genre=false (tag capture is unchanged), so
// re-run this after every backfill-mb-tags / mirror refresh.
//
// Usage: tsx scripts/mark-mb-genres.ts [--dry-run]
//   --dry-run  print what would change, write nothing

import 'dotenv/config'
import { mbDb } from '../src/db/musicbrainzDb.js'
import { db } from '../src/db/database.js'
import { planGenreMarks, loadTagStates, applyGenreMarks } from '../src/services/mbGenres.js'

const dryRun = process.argv.includes('--dry-run')

async function main() {
  if (!process.env.MUSICBRAINZ_DB) {
    throw new Error('MUSICBRAINZ_DB is not set — the genre list comes from the mirror')
  }
  const genreRows = await mbDb.selectFrom('genre').select(['id', 'name']).execute()
  if (genreRows.length === 0) {
    throw new Error('The mirror has no genre rows — load them before running this (nothing changed)')
  }
  const byId = new Map(genreRows.map(g => [g.id, g.name]))
  const aliasRows = await mbDb.selectFrom('genre_alias').select(['genre', 'name']).orderBy('id').execute()
  const aliases = aliasRows
    .filter(a => byId.has(a.genre))
    .map(a => ({ name: a.name, genre: byId.get(a.genre)! }))
  console.log(`Mirror: ${genreRows.length} genres, ${aliases.length} aliases`)

  const tags = await loadTagStates()
  const changes = planGenreMarks(tags, { genres: genreRows.map(g => g.name), aliases })
  const toGenre = changes.filter(c => c.is_genre)
  const toNonGenre = changes.filter(c => !c.is_genre)

  console.log(`mb_tags rows: ${tags.length}`)
  console.log(`${dryRun ? 'Would mark' : 'Marking'} as genre (new or re-mapped): ${toGenre.length}`)
  for (const c of toGenre) console.log(`  + ${c.name}${c.genre_name !== c.name ? ` -> ${c.genre_name}` : ''}`)
  console.log(`${dryRun ? 'Would unmark' : 'Unmarking'} (no longer a genre): ${toNonGenre.length}`)
  for (const c of toNonGenre) console.log(`  - ${c.name}`)

  if (dryRun) {
    console.log('\nDry run: nothing written.')
    return
  }
  await applyGenreMarks(changes)
  console.log('\nDone.')
}

main()
  .catch(err => {
    console.error(`❌ ${(err as Error).message}`)
    process.exitCode = 1
  })
  .finally(async () => {
    await db.destroy()
    await mbDb.destroy()
  })

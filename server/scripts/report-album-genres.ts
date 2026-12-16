#!/usr/bin/env tsx
// server/scripts/report-album-genres.ts
// Read-only coverage report for the album_genres view (#83): album counts by
// genre source, the top 30 genres, and 20 random albums for a spot check.
//
// Usage: tsx scripts/report-album-genres.ts

import 'dotenv/config'
import { sql } from 'kysely'
import { db } from '../src/db/database.js'

async function main() {
  const total = await db.selectFrom('albums').select(sql<number>`count(*)::int`.as('n')).executeTakeFirstOrThrow()
  const bySource = await sql<{ source: string; n: number }>`
    SELECT source, count(DISTINCT album_id)::int AS n FROM album_genres GROUP BY source`.execute(db)
  const count = (s: string) => bySource.rows.find(r => r.source === s)?.n ?? 0
  const album = count('album')
  const artist = count('artist')

  console.log(`Albums: ${total.n}`)
  console.log(`  genres from the album itself: ${album}`)
  console.log(`  genres from the artist:       ${artist}`)
  console.log(`  no genres:                    ${total.n - album - artist}`)

  const tagStats = await db.selectFrom('mb_tags')
    .select([sql<number>`count(*)::int`.as('total'), sql<number>`(count(*) FILTER (WHERE is_genre))::int`.as('genres')])
    .executeTakeFirstOrThrow()
  console.log(`\nmb_tags flagged as genre: ${tagStats.genres} of ${tagStats.total}`)

  const top = await sql<{ genre: string; n: number }>`
    SELECT genre, count(*)::int AS n FROM album_genres
    GROUP BY genre ORDER BY n DESC, genre LIMIT 30`.execute(db)
  console.log('\nTop 30 genres by album count:')
  top.rows.forEach((r, i) => console.log(`  ${String(i + 1).padStart(2)}. ${r.genre} — ${r.n}`))

  const sample = await sql<{ id: number; title: string; artist: string | null; genres: string | null }>`
    SELECT a.id, a.title, ar.name AS artist,
           (SELECT string_agg(g.genre || ' [' || g.source || ']', ', ' ORDER BY g.rank)
              FROM album_genres g WHERE g.album_id = a.id) AS genres
    FROM albums a LEFT JOIN artists ar ON ar.id = a.artist_id
    ORDER BY random() LIMIT 20`.execute(db)
  console.log('\n20 random albums:')
  for (const r of sample.rows) {
    console.log(`  #${r.id} ${r.artist ?? '(no artist)'} — ${r.title}: ${r.genres ?? '(none)'}`)
  }
}

main()
  .catch(err => {
    console.error(`❌ ${(err as Error).message}`)
    process.exitCode = 1
  })
  .finally(() => db.destroy())

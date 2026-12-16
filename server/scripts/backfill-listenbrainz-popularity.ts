#!/usr/bin/env tsx
// server/scripts/backfill-listenbrainz-popularity.ts (#84)
// For each artist with a musicbrainz_id, fetches their top recordings from
// ListenBrainz and stores listen counts on matching library tracks
// (track_popularity). Matches by recording MBID first, then exact normalized
// title. Requests go one at a time and honor ListenBrainz rate limiting.
//
// Usage: tsx scripts/backfill-listenbrainz-popularity.ts [--limit N] [--dry-run] [--force] [--max-age-days N]
//   --limit N          process at most N artists (that actually need a fetch)
//   --dry-run          fetch and match, log, but write nothing
//   --force            ignore the resume marker and re-fetch every artist
//   --max-age-days N   re-fetch artists last checked more than N days ago (default 30)
//
// Resumable: each completed artist is recorded in external_lookups
// (service 'listenbrainz_popularity'); a re-run skips artists checked recently.
// A failed fetch records nothing, so the next run retries it.
import 'dotenv/config'
import { sql } from 'kysely'
import { db } from '../src/db/database.js'
import { fetchTopRecordings, libraryTracksForArtist, matchRecordings, saveListenCounts } from '../src/services/listenbrainzPopularity.js'

const SERVICE = 'listenbrainz_popularity'
const args = process.argv.slice(2)
const getArg = (flag: string) => {
  const i = args.indexOf(flag)
  return i !== -1 ? args[i + 1] : undefined
}
const dryRun = args.includes('--dry-run')
const force = args.includes('--force')
const limit = getArg('--limit') ? parseInt(getArg('--limit')!) : undefined
const maxAgeDays = getArg('--max-age-days') ? parseInt(getArg('--max-age-days')!) : 30
if ((limit !== undefined && !(limit > 0)) || !(maxAgeDays >= 0)) {
  console.error('--limit and --max-age-days must be positive numbers')
  process.exit(1)
}

async function main() {
  const artists = await sql<{ id: number; name: string; musicbrainz_id: string; checked_at: Date | null }>`
    SELECT a.id, a.name, a.musicbrainz_id, el.checked_at
    FROM artists a
    LEFT JOIN external_lookups el
      ON el.entity_type = 'artist' AND el.entity_id = a.id AND el.service = ${SERVICE}
    WHERE a.musicbrainz_id IS NOT NULL AND a.musicbrainz_id <> ''
      AND EXISTS (SELECT 1 FROM tracks t JOIN albums al ON al.id = t.album_id
                  WHERE t.approved = true AND COALESCE(t.artist_id, al.artist_id) = a.id)
    ORDER BY a.id
  `.execute(db)

  const cutoff = Date.now() - maxAgeDays * 86_400_000
  let processed = 0, withMatches = 0, totalMatched = 0, totalUnmatched = 0, failed = 0, skipped = 0
  console.log(`${dryRun ? '[dry-run] ' : ''}${artists.rows.length} candidate artists`)

  for (const a of artists.rows) {
    if (!force && a.checked_at && new Date(a.checked_at).getTime() > cutoff) { skipped++; continue }
    if (limit !== undefined && processed >= limit) break
    processed++
    try {
      const recordings = await fetchTopRecordings(a.musicbrainz_id)
      const tracks = await libraryTracksForArtist(a.id)
      const matches = matchRecordings(recordings, tracks)
      const byMbid = matches.filter((m) => m.by === 'mbid').length
      const unmatched = tracks.length - matches.length
      totalMatched += matches.length
      totalUnmatched += unmatched
      if (matches.length > 0) withMatches++
      console.log(`artist ${a.id} "${a.name}": ${recordings.length} LB recordings, ${tracks.length} library tracks, matched ${matches.length} (${byMbid} by mbid, ${matches.length - byMbid} by title), unmatched ${unmatched}`)
      if (!dryRun) {
        await saveListenCounts(matches)
        await db.insertInto('external_lookups')
          .values({ entity_type: 'artist', entity_id: a.id, service: SERVICE, checked_at: new Date(), result: recordings.length ? 'found' : 'not_found' })
          .onConflict((oc) => oc.columns(['entity_type', 'entity_id', 'service']).doUpdateSet({ checked_at: new Date(), result: recordings.length ? 'found' : 'not_found' }))
          .execute()
      }
    } catch (err) {
      failed++
      console.warn(`artist ${a.id} "${a.name}": FAILED ${(err as Error).message} (will retry next run)`)
    }
  }
  console.log(`done: ${processed} fetched, ${skipped} skipped (recent), ${failed} failed; ${withMatches} artists with matches; ${totalMatched} tracks matched, ${totalUnmatched} unmatched${dryRun ? ' (dry run, nothing written)' : ''}`)
}

main().then(() => db.destroy()).catch(async (err) => { console.error(err); await db.destroy(); process.exit(1) })

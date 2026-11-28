#!/usr/bin/env tsx
// server/scripts/merge-misfiled-tracks.ts
// Merges duplicate tracks into the tracks being kept, from a CSV of pairs:
//
//   remove_track_id,keep_track_id
//   9183,205393
//
// Each removed track's playlist entries, plays, favorites, notes, tags,
// credits, factoids, jukebox requests and upload history move to the kept
// track (mergeTrackInto), then the removed track is deleted, along with its
// media_files row if nothing else uses it. Files on disk are NEVER deleted.
//
// Usage: tsx scripts/merge-misfiled-tracks.ts --pairs <file.csv> [--apply] [--report <file.csv>]
//   Default is a dry run: every merge runs inside a transaction that is then
//   rolled back, so the report is exactly what --apply would do. --apply
//   commits. The whole file is validated first (every id exists, no track
//   removed twice, no kept track also removed) in both modes; any problem
//   stops the run before anything is written. One failing pair rolls back
//   every pair.
//   --report defaults to merge-report-<YYYYMMDD-HHMMSS>.csv in the current
//   directory: one row per pair with both tracks' titles, artists, albums and
//   files, and the reference counts moved. title_mismatch=true marks pairs
//   whose titles don't roughly agree — look at those before applying.
import 'dotenv/config'
import fs from 'fs'
import { db } from '../src/db/database.js'
import { parsePairsCsv, runPairMerges, reportToCsvRows } from '../src/services/misfiledTrackMerge.js'

const args = process.argv.slice(2)
const getArg = (flag: string) => {
  const i = args.indexOf(flag)
  return i !== -1 ? args[i + 1] : undefined
}
const apply = args.includes('--apply')
const pairsPath = getArg('--pairs')
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
const reportPath = getArg('--report') || `merge-report-${stamp}.csv`

async function main(): Promise<number> {
  console.log(apply
    ? '⚠️  APPLY mode: database will be modified'
    : '🔍 Dry-run mode: no writes will occur (pass --apply to modify the database)')
  if (!pairsPath) {
    console.error('Usage: tsx scripts/merge-misfiled-tracks.ts --pairs <file.csv> [--apply] [--report <file.csv>]')
    return 1
  }

  const { pairs, problems: parseProblems } = parsePairsCsv(fs.readFileSync(pairsPath, 'utf8'))
  if (parseProblems.length > 0 || pairs.length === 0) {
    for (const p of parseProblems) console.error(`❌ ${p}`)
    if (pairs.length === 0) console.error('❌ no pairs found')
    return 1
  }

  const result = await runPairMerges(pairs, { apply })
  if ('problems' in result) {
    for (const p of result.problems) console.error(`❌ ${p}`)
    console.error(`Nothing was changed (${result.problems.length} problem(s)).`)
    return 1
  }

  for (const r of result.reports) {
    console.log(`  remove #${r.removeId} "${r.removeTitle ?? ''}" (${r.removeAlbum ?? '?'}) → keep #${r.keepId} "${r.keepTitle ?? ''}" (${r.keepAlbum ?? '?'})${r.titleMismatch ? '  ⚠️ title mismatch' : ''}`)
  }
  fs.writeFileSync(reportPath, reportToCsvRows(result.reports))
  const sum = (k: 'plays' | 'playlistEntries') => result.reports.reduce((s, r) => s + r[k], 0)
  const mismatches = result.reports.filter((r) => r.titleMismatch).length
  console.log(`\n${result.applied ? '✅ Merged' : '🔍 Would merge'} ${result.reports.length} pair(s): ${sum('plays')} play(s) and ${sum('playlistEntries')} playlist entr(ies) moved, ${mismatches} title mismatch(es).`)
  console.log(`📋 Report: ${reportPath}`)
  return 0
}

main()
  .then(async (code) => { await db.destroy(); process.exit(code) })
  .catch(async (e) => { console.error('❌', e); await db.destroy(); process.exit(1) })

// server/src/services/misfiledTrackMerge.test.ts
import { test, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { db } from '../db/database.js'
import { createArtist, createAlbum, createMediaFile, createTrack, createLog, createPlaylist, cleanupFixtures } from '../test/fixtures.js'
import { parsePairsCsv, validatePairs, runPairMerges, titleMismatch, reportToCsvRows, type TrackPair } from './misfiledTrackMerge.js'
import { mergeTrackInto } from './trackMergeService.js'

beforeEach(async () => { await cleanupFixtures() })
after(async () => { await cleanupFixtures(); await db.destroy() })

const exists = async (id: number) => !!(await db.selectFrom('tracks').select('id').where('id', '=', id).executeTakeFirst())
const pair = (removeId: number, keepId: number, line = 1): TrackPair => ({ removeId, keepId, line })

async function twoTracks(label: string, { sharedFile = false } = {}) {
  const artist = await createArtist(`${label}-artist`)
  const album = await createAlbum(`${label}-album`, artist.id)
  const other = await createAlbum(`${label}-misfiled`, artist.id)
  const file = await createMediaFile(`${label}-file`)
  const keep = await createTrack(`${label}-keep`, album.id, artist.id, file.id)
  const remove = await createTrack(`${label}-remove`, other.id, artist.id, sharedFile ? file.id : (await createMediaFile(`${label}-file2`)).id)
  return { artist, album, other, keep, remove }
}

test('parsePairsCsv tolerates header, blanks, spaces and CRLF', () => {
  const r = parsePairsCsv('remove_track_id,keep_track_id\r\n\r\n 12 , 34 \r\n56,78\n')
  assert.deepEqual(r.pairs, [{ removeId: 12, keepId: 34, line: 3 }, { removeId: 56, keepId: 78, line: 4 }])
  assert.deepEqual(r.problems, [])
})

test('parsePairsCsv reports a bad line', () => {
  const r = parsePairsCsv('1,2\nabc,3\n')
  assert.deepEqual(r.problems, ['line 2: expected remove_track_id,keep_track_id'])
  assert.deepEqual(r.pairs, [{ removeId: 1, keepId: 2, line: 1 }])
})

test('parsePairsCsv reports a typo in the first row of a file with no header', () => {
  const r = parsePairsCsv('9183,2O5393\n9200,205393\n')
  assert.deepEqual(r.problems, ['line 1: expected remove_track_id,keep_track_id'])
  assert.deepEqual(r.pairs, [{ removeId: 9200, keepId: 205393, line: 2 }])
})

test('validatePairs reports missing ids', async () => {
  const { remove } = await twoTracks('missing')
  const problems = await validatePairs([pair(remove.id, 2147483000)], db)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /line 1: track 2147483000 not found/)
})

test('validatePairs reports the same track on both sides', async () => {
  const { keep } = await twoTracks('same')
  assert.deepEqual(await validatePairs([pair(keep.id, keep.id)], db), ['line 1: remove and keep are the same track'])
})

test('validatePairs reports duplicate removes and kept-also-removed', async () => {
  const x = await twoTracks('dupes')
  const y = await twoTracks('dupes2')
  const problems = await validatePairs([
    pair(x.remove.id, x.keep.id, 1),
    pair(x.remove.id, y.keep.id, 2),
    pair(x.keep.id, y.remove.id, 3),
  ], db)
  assert.equal(problems.length, 2, problems.join('\n'))
  assert.ok(problems.some((p) => /more than once/.test(p)))
  assert.ok(problems.some((p) => /also being removed/.test(p)))
})

test('dry run reports counts and changes nothing', async () => {
  const { artist, other, keep, remove } = await twoTracks('dry', { sharedFile: true })
  await createLog(other.id, remove.id, artist.id, new Date())
  const pl = await createPlaylist('dry-pl')
  await db.insertInto('playlist_tracks').values({ playlist_id: pl.id, track_id: remove.id, order: 1 } as never).execute()

  const result = await runPairMerges([pair(remove.id, keep.id)], { apply: false })

  assert.ok('reports' in result, JSON.stringify(result))
  assert.equal(result.applied, false)
  const [r] = result.reports
  assert.equal(r.plays, 1)
  assert.equal(r.playlistEntries, 1)
  assert.equal(r.sameFile, true)
  assert.equal(r.removeAlbum, other.title)
  assert.ok(await exists(remove.id), 'dry run must not delete')
  const log = await db.selectFrom('logs').select('track_id').where('album_id', '=', other.id).executeTakeFirst()
  assert.equal(log?.track_id, remove.id, 'dry run must not move logs')
})

test('apply merges every pair', async () => {
  const x = await twoTracks('apply1')
  const y = await twoTracks('apply2')
  await createLog(x.other.id, x.remove.id, x.artist.id, new Date())

  const result = await runPairMerges([pair(x.remove.id, x.keep.id, 1), pair(y.remove.id, y.keep.id, 2)], { apply: true })

  assert.ok('reports' in result && result.applied)
  assert.equal(await exists(x.remove.id), false)
  assert.equal(await exists(y.remove.id), false)
  const log = await db.selectFrom('logs').select('track_id').where('track_id', '=', x.keep.id).executeTakeFirst()
  assert.ok(log, 'play moved to the kept track')
})

test('a failing pair rolls back the whole run', async () => {
  const x = await twoTracks('fail1')
  const y = await twoTracks('fail2')
  let calls = 0
  const flaky: typeof mergeTrackInto = async (t, l, trx) => {
    if (++calls === 2) throw new Error('boom')
    return mergeTrackInto(t, l, trx)
  }

  await assert.rejects(runPairMerges([pair(x.remove.id, x.keep.id, 1), pair(y.remove.id, y.keep.id, 2)], { apply: true }, flaky), /boom/)

  assert.ok(await exists(x.remove.id), 'first pair must be rolled back too')
})

test('validation problems stop the run before any write', async () => {
  const x = await twoTracks('invalid')
  const result = await runPairMerges([pair(x.remove.id, x.keep.id, 1), pair(x.remove.id, 2147483000, 2)], { apply: true })
  assert.ok('problems' in result && result.problems.length > 0)
  assert.ok(await exists(x.remove.id))
})

test('titleMismatch flags unrelated titles only', () => {
  assert.equal(titleMismatch('The Yeahyeahyeah Song', 'The Yeah Yeah Yeah Song'), false)
  assert.equal(titleMismatch('What Is the Light', 'What is the Light? (An Untested Hypothesis)'), false)
  assert.equal(titleMismatch('Learn to Smile', 'Fox on the Run'), true)
})

test('titleMismatch flags a missing title', () => {
  assert.equal(titleMismatch('', 'Ghetto Defendant'), true)
  assert.equal(titleMismatch(null, 'Ghetto Defendant'), true)
  assert.equal(titleMismatch('Ghetto Defendant', null), true)
})

test('reportToCsvRows quotes text and escapes embedded quotes', async () => {
  const x = await twoTracks('csv')
  const result = await runPairMerges([pair(x.remove.id, x.keep.id)], { apply: false })
  assert.ok('reports' in result)
  const csv = reportToCsvRows([{ ...result.reports[0], removeTitle: 'Say "Hi", Bye' }])
  const [header, row] = csv.trimEnd().split('\n')
  assert.match(header, /^remove_id,keep_id,remove_title,keep_title,/)
  assert.ok(row.includes('"Say ""Hi"", Bye"'), row)
})

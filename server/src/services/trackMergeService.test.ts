// server/src/services/trackMergeService.test.ts
// mergeTrackInto folds a duplicate track into the one being kept. Anything that
// points at the duplicate has to follow it: logs has no FK (rows would dangle),
// and jukebox_queue_submissions / upload_queue cascade on delete (rows would vanish).
import { test, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { db } from '../db/database.js'
import {
  createArtist, createAlbum, createMediaFile, createTrack, createLog, createPlaylist,
  createUser, createJukeboxDevice, fixtureName, cleanupFixtures,
} from '../test/fixtures.js'
import { mergeTrackInto } from './trackMergeService.js'

const UPLOAD_PATH = `/tmp/${fixtureName('upload')}.mp3`

const cleanup = async () => {
  await db.deleteFrom('upload_queue').where('file_path', '=', UPLOAD_PATH).execute()
  await cleanupFixtures()
}

beforeEach(cleanup)
after(async () => { await cleanup(); await db.destroy() })

// Artist A's album holds the track kept; artist B's album holds the misfiled duplicate.
async function setup({ sharedFile = false } = {}) {
  const a = await createArtist('keep-artist')
  const a1 = await createAlbum('keep-album', a.id)
  const b = await createArtist('loser-artist')
  const b1 = await createAlbum('loser-album', b.id)
  const keepFile = await createMediaFile('keep-file')
  const loserFile = sharedFile ? keepFile : await createMediaFile('loser-file')
  const keep = await createTrack('keep', a1.id, a.id, keepFile.id)
  const loser = await createTrack('loser', b1.id, b.id, loserFile.id)
  return { a, a1, b, b1, keep, loser, keepFile }
}

const merge = (keepId: number, loserId: number) =>
  db.transaction().execute((trx) => mergeTrackInto(keepId, loserId, trx))

test('merge moves logs, jukebox submissions and upload queue rows', async () => {
  const { a, a1, b, b1, keep, loser } = await setup()
  await createLog(b1.id, loser.id, b.id, new Date())
  const user = await createUser('guest')
  const device = await createJukeboxDevice('kiosk', user.id)
  const sub = await db.insertInto('jukebox_queue_submissions')
    .values({ jukebox_device_id: device.id, track_id: loser.id, spotify_track: null, submitted_by_name: 'guest', submitted_by_user_id: null })
    .returning('id').executeTakeFirstOrThrow()
  const upload = await db.insertInto('upload_queue')
    .values({ status: 'completed', file_path: UPLOAD_PATH, original_filename: 'x.mp3', file_hash: 'f'.repeat(32), is_compilation: false, is_single: false, track_id: loser.id } as never)
    .returning('id').executeTakeFirstOrThrow()

  await merge(keep.id, loser.id)

  const logs = await db.selectFrom('logs').select(['track_id', 'album_id', 'artist_id']).where('album_id', 'in', [a1.id, b1.id]).execute()
  assert.deepEqual(logs, [{ track_id: keep.id, album_id: a1.id, artist_id: a.id }])
  const subRow = await db.selectFrom('jukebox_queue_submissions').select('track_id').where('id', '=', sub.id).executeTakeFirst()
  assert.equal(subRow?.track_id, keep.id, 'guest request must survive, pointing at the kept track')
  const uploadRow = await db.selectFrom('upload_queue').select('track_id').where('id', '=', upload.id).executeTakeFirst()
  assert.equal(uploadRow?.track_id, keep.id, 'upload history must survive, pointing at the kept track')
  assert.equal(await db.selectFrom('tracks').select('id').where('id', '=', loser.id).executeTakeFirst(), undefined)
})

test('merge keeps a shared media file', async () => {
  const { keep, loser, keepFile } = await setup({ sharedFile: true })
  await merge(keep.id, loser.id)
  const mf = await db.selectFrom('media_files').select('id').where('id', '=', keepFile.id).executeTakeFirst()
  assert.ok(mf, 'the kept track still plays this file')
})

test('merge does not double a playlist entry', async () => {
  const { keep, loser } = await setup()
  const pl = await createPlaylist('both')
  await db.insertInto('playlist_tracks').values([
    { playlist_id: pl.id, track_id: keep.id, order: 1 },
    { playlist_id: pl.id, track_id: loser.id, order: 2 },
  ] as never).execute()

  await merge(keep.id, loser.id)

  const rows = await db.selectFrom('playlist_tracks').select('track_id').where('playlist_id', '=', pl.id).execute()
  assert.deepEqual(rows, [{ track_id: keep.id }])
})

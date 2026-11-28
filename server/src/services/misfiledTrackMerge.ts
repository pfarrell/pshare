// server/src/services/misfiledTrackMerge.ts
// Batch merge of duplicate tracks into their kept copies, driven by a list of
// (remove, keep) pairs — built for the 2026-11-28 misfile cleanup (tracks
// filed on another artist's album that duplicate a correctly filed track),
// but any source of pairs works.
//
// The whole run is one transaction. Every pair is reported (reference counts
// taken before its merge) and merged; a dry run then rolls the transaction
// back, so its report is exactly what an applied run does. Any error rolls
// back every pair. Only DB rows are removed — never files on disk.
import { sql, type Kysely } from 'kysely'
import { db, type Database } from '../db/database.js'
import { mergeTrackInto } from './trackMergeService.js'

export type TrackPair = { removeId: number; keepId: number; line: number }

export type PairReport = {
  removeId: number
  keepId: number
  removeTitle: string | null
  keepTitle: string | null
  removeArtist: string | null
  keepArtist: string | null
  removeAlbum: string | null
  keepAlbum: string | null
  removeFile: string | null
  keepFile: string | null
  sameFile: boolean
  titleMismatch: boolean
  playlistEntries: number
  plays: number
  favorites: number
  tags: number
  notes: number
  credits: number
  factoids: number
  jukeboxRequests: number
}

export type RunResult = { applied: boolean; reports: PairReport[] } | { applied: false; problems: string[] }

const INT = /^\d+$/

export function parsePairsCsv(text: string): { pairs: TrackPair[]; problems: string[] } {
  const pairs: TrackPair[] = []
  const problems: string[] = []
  let seenData = false
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1
    if (raw.trim() === '') return
    const cells = raw.split(',').map((c) => c.trim())
    const ok = cells.length === 2 && cells.every((c) => INT.test(c) && Number(c) > 0)
    if (ok) {
      pairs.push({ removeId: Number(cells[0]), keepId: Number(cells[1]), line })
    } else if (!seenData && !/\d/.test(raw)) {
      // The first non-blank line may be a header — but only one with no digits,
      // so a typo'd first data row ("9183,2O5393") is reported, not skipped.
    } else {
      problems.push(`line ${line}: expected remove_track_id,keep_track_id`)
    }
    seenData = true
  })
  return { pairs, problems }
}

export async function validatePairs(pairs: TrackPair[], trx: Kysely<Database>): Promise<string[]> {
  const problems: string[] = []
  const ids = [...new Set(pairs.flatMap((p) => [p.removeId, p.keepId]))]
  const found = new Set(
    ids.length ? (await trx.selectFrom('tracks').select('id').where('id', 'in', ids).execute()).map((r) => r.id) : [],
  )
  const removedAt = new Map<number, number>()
  for (const p of pairs) {
    for (const id of [p.removeId, p.keepId]) if (!found.has(id)) problems.push(`line ${p.line}: track ${id} not found`)
    if (p.removeId === p.keepId) problems.push(`line ${p.line}: remove and keep are the same track`)
    const earlier = removedAt.get(p.removeId)
    if (earlier !== undefined) problems.push(`line ${p.line}: track ${p.removeId} is removed more than once (also line ${earlier})`)
    else removedAt.set(p.removeId, p.line)
  }
  for (const p of pairs) {
    const removedLine = removedAt.get(p.keepId)
    if (removedLine !== undefined && p.removeId !== p.keepId) {
      problems.push(`line ${p.line}: kept track ${p.keepId} is also being removed (line ${removedLine})`)
    }
  }
  return problems
}

const norm = (s: string | null) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

export function titleMismatch(a: string | null, b: string | null): boolean {
  const x = norm(a)
  const y = norm(b)
  // An empty title "contains" nothing and is contained by everything — flag it,
  // since a blank-titled duplicate is exactly the row worth a second look.
  if (!x || !y) return true
  return !(x.includes(y) || y.includes(x))
}

async function describe(id: number, trx: Kysely<Database>) {
  return trx
    .selectFrom('tracks as t')
    .leftJoin('artists as ar', 'ar.id', 't.artist_id')
    .leftJoin('albums as al', 'al.id', 't.album_id')
    .leftJoin('media_files as mf', 'mf.id', 't.media_file_id')
    .select(['t.title', 't.media_file_id', 'ar.name as artist', 'al.title as album', 'mf.absolute_path as file'])
    .where('t.id', '=', id)
    .executeTakeFirstOrThrow()
}

async function countRefs(id: number, trx: Kysely<Database>) {
  const row = await sql<{
    playlist_entries: string; plays: string; favorites: string; tags: string
    notes: string; credits: string; factoids: string; jukebox_requests: string
  }>`select
      (select count(*) from playlist_tracks where track_id = ${id}) as playlist_entries,
      (select count(*) from logs where track_id = ${id}) as plays,
      (select count(*) from favorites where kind = 'track' and target_id = ${id}) as favorites,
      (select count(*) from tags_tracks where track_id = ${id}) as tags,
      (select count(*) from notes where kind = 'track' and target_id = ${id}) as notes,
      (select count(*) from track_artists where track_id = ${id}) as credits,
      (select count(*) from factoids where kind = 'track' and target_id = ${id}) as factoids,
      (select count(*) from jukebox_queue_submissions where track_id = ${id}) as jukebox_requests`.execute(trx)
  const r = row.rows[0]
  return {
    playlistEntries: Number(r.playlist_entries), plays: Number(r.plays), favorites: Number(r.favorites),
    tags: Number(r.tags), notes: Number(r.notes), credits: Number(r.credits), factoids: Number(r.factoids),
    jukeboxRequests: Number(r.jukebox_requests),
  }
}

async function reportPair(p: TrackPair, trx: Kysely<Database>): Promise<PairReport> {
  const [rm, kp, refs] = await Promise.all([describe(p.removeId, trx), describe(p.keepId, trx), countRefs(p.removeId, trx)])
  return {
    removeId: p.removeId,
    keepId: p.keepId,
    removeTitle: rm.title,
    keepTitle: kp.title,
    removeArtist: rm.artist,
    keepArtist: kp.artist,
    removeAlbum: rm.album,
    keepAlbum: kp.album,
    removeFile: rm.file,
    keepFile: kp.file,
    sameFile: rm.media_file_id != null && rm.media_file_id === kp.media_file_id,
    titleMismatch: titleMismatch(rm.title, kp.title),
    ...refs,
  }
}

class DryRunRollback extends Error {
  constructor(readonly reports: PairReport[]) { super('dry run') }
}
class ValidationRollback extends Error {
  constructor(readonly problems: string[]) { super('invalid pairs') }
}

// `merge` is injectable so tests can force a mid-run failure; production uses mergeTrackInto.
export async function runPairMerges(
  pairs: TrackPair[],
  opts: { apply: boolean },
  merge: typeof mergeTrackInto = mergeTrackInto,
): Promise<RunResult> {
  try {
    const reports = await db.transaction().execute(async (trx) => {
      const problems = await validatePairs(pairs, trx)
      if (problems.length > 0) throw new ValidationRollback(problems)
      const out: PairReport[] = []
      // Sequential: each merge must see the previous one's effects.
      for (const p of pairs) {
        out.push(await reportPair(p, trx))
        await merge(p.keepId, p.removeId, trx)
      }
      if (!opts.apply) throw new DryRunRollback(out)
      return out
    })
    return { applied: true, reports }
  } catch (e) {
    if (e instanceof DryRunRollback) return { applied: false, reports: e.reports }
    if (e instanceof ValidationRollback) return { applied: false, problems: e.problems }
    throw e
  }
}

const COLUMNS: [string, keyof PairReport][] = [
  ['remove_id', 'removeId'], ['keep_id', 'keepId'], ['remove_title', 'removeTitle'], ['keep_title', 'keepTitle'],
  ['remove_artist', 'removeArtist'], ['keep_artist', 'keepArtist'], ['remove_album', 'removeAlbum'], ['keep_album', 'keepAlbum'],
  ['remove_file', 'removeFile'], ['keep_file', 'keepFile'], ['same_file', 'sameFile'], ['title_mismatch', 'titleMismatch'],
  ['playlist_entries', 'playlistEntries'], ['plays', 'plays'], ['favorites', 'favorites'], ['tags', 'tags'],
  ['notes', 'notes'], ['credits', 'credits'], ['factoids', 'factoids'], ['jukebox_requests', 'jukeboxRequests'],
]

const cell = (v: unknown) =>
  typeof v === 'number' || typeof v === 'boolean' ? String(v) : `"${String(v ?? '').replace(/"/g, '""')}"`

export function reportToCsvRows(reports: PairReport[]): string {
  const lines = [COLUMNS.map(([h]) => h).join(',')]
  for (const r of reports) lines.push(COLUMNS.map(([, k]) => cell(r[k])).join(','))
  return lines.join('\n') + '\n'
}

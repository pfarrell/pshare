import 'dotenv/config'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import search from './search.js'
import { createArtist, createAlbum, createTrack, createTag, tagTrack, tagArtist, createProfile, createUser, cleanupFixtures } from '../test/fixtures.js'
import { db } from '../db/database.js'

const userIds: number[] = []
after(async () => {
  if (userIds.length) await db.deleteFrom('favorites').where('user_id', 'in', userIds).execute()
  await cleanupFixtures()
})

// The characters each key of the app covers. Dynamic import of a computed URL: the
// frontend file is outside this project's tsc root.
const appSets = async (): Promise<string[]> => {
  const { RANGES } = await import(new URL('../../../src/big/bigConfig.js', import.meta.url).href)
  return RANGES.map((range: { chars: string }) => range.chars)
}
// What a user taps to spell `text` (already plain letters and digits).
const tapsFor = (sets: string[], text: string) =>
  [...text].map((ch) => sets.find((set) => set.includes(ch))!).join(',')

const appWithUser = (user: any) => {
  const app = new Hono()
  app.use('*', async (c, next) => { if (user) c.set('user' as never, user as never); await next() })
  app.route('/search', search)
  return app
}

const newUser = async (label: string) => {
  const user = await createUser(label)
  userIds.push(user.id)
  return user
}

// Fixture tracks are tagged with a fresh profile tag so the dev DB's own songs stay out of the results.
const setup = async (label: string) => {
  const user = await newUser(`${label}-user`)
  const artist = await createArtist(`${label}-artist`)
  const album = await createAlbum(`${label}-album`, artist.id)
  const tag = await createTag(`${label}-tag`)
  const profile = await createProfile(`${label}-profile`, [tag.id])
  // createTrack prefixes the title; cleanup also finds tracks through their
  // fixture album, so the title can then be anything.
  const song = async (title: string, { albumId = album.id, artistId = artist.id as number | null, tagged = true } = {}) => {
    const track = await createTrack(`${label}-song`, albumId, artistId)
    await db.updateTable('tracks').set({ title }).where('id', '=', track.id).execute()
    if (tagged) await tagTrack(track.id, tag.id)
    return track
  }
  const find = async (text: string, { sets, profileId = profile.id as number | string | null }: { sets?: string[]; profileId?: number | string | null } = {}) => {
    const qs = new URLSearchParams({ taps: tapsFor(sets ?? await appSets(), text) })
    if (profileId !== null) qs.set('profileId', String(profileId))
    const res = await appWithUser(user).request(`/search/keypad?${qs}`)
    assert.equal(res.status, 200)
    return (await res.json()).tracks as any[]
  }
  const ids = async (text: string, opts?: Parameters<typeof find>[1]) => (await find(text, opts)).map((t) => t.id)
  const favorite = (trackId: number) =>
    db.insertInto('favorites').values({ user_id: user.id, kind: 'track', target_id: trackId }).execute()
  return { user, artist, album, tag, profile, song, find, ids, favorite }
}

test('GET /search/keypad matches titles from any word, across breaks, punctuation and accents', async () => {
  const { song, ids } = await setup('keypad-match')
  const thumping = await song('Tubthumping')
  const stop = await song("Don't Stop")
  const curly = await song('Can’t Wait')
  const rem = await song('R.E.M. Blues')
  const bjork = await song('Björk (Live)')
  const nordic = await song('Smørrebrød')

  const expectOnly = async (text: string, track: { id: number }) =>
    assert.deepEqual(await ids(text), [track.id], text)

  await expectOnly('tubthumping', thumping)
  await expectOnly('dontstop', stop)
  await expectOnly('stop', stop)
  await expectOnly('cantwait', curly)
  await expectOnly('remblues', rem)
  await expectOnly('bjorklive', bjork)
  await expectOnly('smorrebrod', nordic)
  // Not from the middle of a word.
  assert.equal((await ids('humping')).includes(thumping.id), false)
})

test('GET /search/keypad matches whatever characters each tap covers, not the app’s keys', async () => {
  const { song, ids } = await setup('keypad-othersets')
  const sets = ['aeiou0123456789', 'bcdfghjklm', 'npqrs', 'tvwxyz']
  const vest = await song('Vest')
  // A near miss: these sets tell it apart from “Vest”, though other ranges may not.
  const ueus = await song('Ueus')
  assert.deepEqual(await ids('vest', { sets }), [vest.id])
  assert.deepEqual(await ids('ueus', { sets }), [ueus.id])
})

test('GET /search/keypad ranks whole title, favorites, start of title, then title', async () => {
  const { song, ids, favorite } = await setup('keypad-rank')
  const later = await song('Zebra Sun')
  const startB = await song('Sunshine Beta')
  const startA = await song('The Sunshine Alpha')
  const starred = await song('Morning Sun')
  const whole = await song('The Sun')
  await favorite(starred.id)

  assert.deepEqual(await ids('sun'), [whole.id, starred.id, startB.id, startA.id])
  assert.equal((await ids('sun')).includes(later.id), false) // only the top four
})

test('GET /search/keypad gives one row per title and artist, playing favorite, then album copy, then lowest id', async () => {
  const { artist, song, ids, favorite } = await setup('keypad-copies')
  const compilation = await createAlbum('keypad-copies-compilation', artist.id)
  await db.updateTable('albums').set({ is_compilation: true }).where('id', '=', compilation.id).execute()
  const other = await createArtist('keypad-copies-other')

  await song('Waterfall', { albumId: compilation.id })
  const onAlbum = await song('WATERFALL')
  await song('Waterfall')
  const cover = await song('Waterfall', { artistId: other.id })

  const rows = await ids('waterfall')
  assert.deepEqual([...rows].sort(), [onAlbum.id, cover.id].sort())

  const starred = await song('waterfall', { albumId: compilation.id })
  await favorite(starred.id)
  assert.deepEqual(await ids('waterfall'), [starred.id, cover.id])
})

test("GET /search/keypad ignores other users' favorites", async () => {
  const { song, ids } = await setup('keypad-otherfav')
  const first = await song('Lantern')
  const second = await song('Lantern')
  const other = await newUser('keypad-otherfav-other')
  await db.insertInto('favorites').values({ user_id: other.id, kind: 'track', target_id: second.id }).execute()
  assert.deepEqual(await ids('lantern'), [first.id])
})

test('GET /search/keypad hides unapproved tracks', async () => {
  const { song, ids } = await setup('keypad-unapproved')
  const hidden = await song('Quartz')
  const shown = await song('Quartz Two')
  await db.updateTable('tracks').set({ approved: false }).where('id', '=', hidden.id).execute()
  assert.deepEqual(await ids('quartz'), [shown.id])
})

test('GET /search/keypad applies the profile filter by track and track-artist tags', async () => {
  const { tag, song, ids } = await setup('keypad-profile')
  const taggedArtist = await createArtist('keypad-profile-tagged')
  await tagArtist(taggedArtist.id, tag.id)
  const byTrack = await song('Pelican One')
  const byArtist = await song('Pelican Two', { artistId: taggedArtist.id, tagged: false })
  const neither = await song('Pelican Three', { tagged: false })

  assert.deepEqual(await ids('pelican'), [byTrack.id, byArtist.id])
  assert.equal((await ids('pelicanthree', { profileId: null })).includes(neither.id), true)
  assert.deepEqual(await ids('pelican', { profileId: 999999999 }), [])
  assert.deepEqual(await ids('pelican', { profileId: 'junk' }), [])
})

test('GET /search/keypad returns tracks in the search track shape', async () => {
  const { artist, album, song, find } = await setup('keypad-shape')
  const track = await song('Marigold')
  const [row] = await find('marigold')
  assert.equal(row.id, track.id)
  assert.equal(row.title, 'Marigold')
  assert.equal(row.artist.id, artist.id)
  assert.equal(row.album.id, album.id)
  assert.match(row.url, new RegExp(`/stream/${track.id}$`))
})

test('GET /search/keypad requires a login', async () => {
  const res = await appWithUser(null).request(`/search/keypad?taps=${tapsFor(await appSets(), 'ab')}`)
  assert.equal(res.status, 401)
})

test('GET /search/keypad rejects bad input', async () => {
  const user = await newUser('keypad-bad-user')
  const bad = [
    '', 'taps=', 'taps=abc', 'taps=abc,', 'taps=abc,,def', 'taps=abc,DEF', 'taps=abc,d.f',
    'taps=abc,%5D', `taps=abc,${'a'.repeat(37)}`, `taps=${Array(65).fill('abc').join(',')}`,
  ]
  for (const qs of bad) {
    const res = await appWithUser(user).request(`/search/keypad?${qs}`)
    assert.equal(res.status, 400, qs)
  }
  const most = await appWithUser(user).request(`/search/keypad?taps=${Array(64).fill('abc').join(',')}`)
  assert.equal(most.status, 200)
})

test('GET /search/keypad writes no logs row', async () => {
  const { song, find } = await setup('keypad-nolog')
  await song('Juniper')
  const newest = async () =>
    (await db.selectFrom('logs').select((eb) => eb.fn.max('id').as('id')).where('action', '=', 'search').executeTakeFirst())?.id ?? null
  const before = await newest()
  await find('juniper')
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(await newest(), before)
})

test('tracks.title_keys follows a new and a renamed track', async () => {
  const { song } = await setup('keypad-column')
  const track = await song("  R.E.M. — Don't Stop (Björk’s Smørrebrød & Œuvre) ")
  const read = async () =>
    (await db.selectFrom('tracks').select('title_keys').where('id', '=', track.id).executeTakeFirstOrThrow()).title_keys
  assert.equal(await read(), 'rem dont stop bjorks smorrebrod oeuvre')
  await db.updateTable('tracks').set({ title: 'Straße #9' }).where('id', '=', track.id).execute()
  assert.equal(await read(), 'strasse 9')
})

test('tracks.title_keys splits words as the browser does for names', async () => {
  // Dynamic import of a computed URL: the frontend file is outside this project's tsc root.
  const { toWords } = await import(new URL('../../../src/big/rangeMatch.js', import.meta.url).href)
  const { song } = await setup('keypad-parity')
  const titles = [
    'Wait…What', 'Wait‥What', 'Wait․ What', '終わり。Start', '終わり｡Start', 'Mr．X', 'No﹒One', 'Wait︙What',
    'Love©Hate', 'Love®Hate', 'Fellini 8½', '1¼Mile', 'Two⅓Three',
    'R.E.M.', 'Don’t ‘Stop’', 'Rock\'n\'Roll', 'AC/DC', 'Ænima (Œuvre)', 'Sigur Rós – Ágætis', 'Beyonce\u0301', 'Łódź Đorđe Þór',
  ]
  for (const title of titles) {
    const track = await song(title)
    const row = await db.selectFrom('tracks').select('title_keys').where('id', '=', track.id).executeTakeFirstOrThrow()
    assert.equal(row.title_keys, toWords(title).join(' '), title)
  }
})

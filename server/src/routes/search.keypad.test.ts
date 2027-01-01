import 'dotenv/config'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import search from './search.js'
import { createArtist, createAlbum, createTrack, createTag, tagTrack, tagArtist, createProfile, createUser, createPlaylist, createFavorite, cleanupFixtures } from '../test/fixtures.js'
import { db } from '../db/database.js'

type Name = { kind: string; id: number; name: string; subtitle: string; favorite: boolean }

// A word no other row can hold, so name tests see only their own rows.
const madeUpWord = () => 'qz' + Array.from({ length: 8 }, () => 'bdgkmnprtvz'[Math.floor(Math.random() * 11)]).join('')

const userIds: number[] = []
// Rows with names the test chose, which cleanupFixtures can't find by prefix.
const named = { artists: [] as number[], albums: [] as number[], playlists: [] as number[] }

const namedArtist = async (name: string, { song = true } = {}) => {
  const artist = await createArtist('keypad-named')
  await db.updateTable('artists').set({ name }).where('id', '=', artist.id).execute()
  named.artists.push(artist.id)
  // On an album of someone else's, so this artist owns nothing.
  if (song) await createTrack('keypad-named', (await hostAlbum()).id, artist.id)
  return artist
}

let host: Promise<{ id: number }> | undefined
const hostAlbum = () => host ??= (async () => {
  const artist = await createArtist('keypad-host')
  const album = await createAlbum('keypad-host', artist.id)
  await db.updateTable('albums').set({ is_compilation: true }).where('id', '=', album.id).execute()
  return album
})()

const namedAlbum = async (title: string, artistId: number, { song = true, approved = true } = {}) => {
  const album = await createAlbum('keypad-named', artistId)
  await db.updateTable('albums').set({ title }).where('id', '=', album.id).execute()
  named.albums.push(album.id)
  if (song) {
    const track = await createTrack('keypad-named', album.id, artistId)
    if (!approved) await db.updateTable('tracks').set({ approved: false }).where('id', '=', track.id).execute()
  }
  return album
}

const namedPlaylist = async (name: string, { auto = false } = {}) => {
  const playlist = await createPlaylist('keypad-named')
  await db.updateTable('playlists').set({ name, auto_generated: auto ? true : null }).where('id', '=', playlist.id).execute()
  named.playlists.push(playlist.id)
  return playlist
}

after(async () => {
  if (userIds.length) await db.deleteFrom('favorites').where('user_id', 'in', userIds).execute()
  if (named.albums.length) {
    await db.deleteFrom('tracks').where('album_id', 'in', named.albums).execute()
    await db.deleteFrom('albums').where('id', 'in', named.albums).execute()
  }
  if (named.artists.length) {
    await db.deleteFrom('tracks').where('artist_id', 'in', named.artists).execute()
    await db.deleteFrom('artists').where('id', 'in', named.artists).execute()
  }
  if (named.playlists.length) await db.deleteFrom('playlists').where('id', 'in', named.playlists).execute()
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
  const body = async (text: string, { sets, profileId = null }: { sets?: string[]; profileId?: number | string | null } = {}) => {
    const qs = new URLSearchParams({ taps: sets ? tapsFor(sets, text) : [...text].join(',') })
    if (profileId !== null) qs.set('profileId', String(profileId))
    const res = await appWithUser(user).request(`/search/keypad?${qs}`)
    assert.equal(res.status, 200)
    return await res.json() as { tracks: any[]; names: Name[] }
  }
  const find = async (text: string, opts?: Parameters<typeof body>[1]) => (await body(text, opts)).tracks
  const ids = async (text: string, opts?: Parameters<typeof find>[1]) => (await find(text, opts)).map((t) => t.id)
  const favorite = (trackId: number) =>
    db.insertInto('favorites').values({ user_id: user.id, kind: 'track', target_id: trackId }).execute()
  return { user, artist, album, tag, profile, song, body, find, ids, favorite }
}

test('GET /search/keypad matches titles from any word, across breaks, punctuation and accents', async () => {
  const w = madeUpWord()
  const { song, ids } = await setup('keypad-match')
  const thumping = await song(`Tubthumping ${w}`)
  const stop = await song(`Don't Stop ${w}`)
  const curly = await song(`Can’t Wait ${w}`)
  const rem = await song(`R.E.M. Blues ${w}`)
  const bjork = await song(`Björk (Live) ${w}`)
  const nordic = await song(`Smørrebrød ${w}`)

  const expectOnly = async (text: string, track: { id: number }) =>
    assert.deepEqual(await ids(text), [track.id], text)

  await expectOnly(`tubthumping${w}`, thumping)
  await expectOnly(`dontstop${w}`, stop)
  await expectOnly(`stop${w}`, stop)
  await expectOnly(`cantwait${w}`, curly)
  await expectOnly(`remblues${w}`, rem)
  await expectOnly(`bjorklive${w}`, bjork)
  await expectOnly(`smorrebrod${w}`, nordic)
  // Not from the middle of a word.
  assert.equal((await ids(`humping${w}`)).includes(thumping.id), false)
})

test('GET /search/keypad matches whatever characters each tap covers, not the app’s keys', async () => {
  const w = madeUpWord()
  const { song, ids } = await setup('keypad-othersets')
  const sets = ['aeiou0123456789', 'bcdfghjklm', 'npqrs', 'tvwxyz']
  const vest = await song(`Vest ${w}`)
  // A near miss: these sets tell it apart from “Vest”, though other ranges may not.
  const ueus = await song(`Ueus ${w}`)
  assert.deepEqual(await ids(`vest${w}`, { sets }), [vest.id])
  assert.deepEqual(await ids(`ueus${w}`, { sets }), [ueus.id])
})

test('GET /search/keypad ranks whole title, favorites, start of title, then title', async () => {
  const { song, ids, favorite } = await setup('keypad-rank')
  const word = madeUpWord()
  const later = await song(`Zebra ${word}`)
  const startB = await song(`${word}shine Beta`)
  const startA = await song(`The ${word}shine Alpha`)
  const starred = await song(`Morning ${word}`)
  const whole = await song(`The ${word}`)
  await favorite(starred.id)

  assert.deepEqual(await ids(word), [whole.id, starred.id, startB.id, startA.id])
  assert.equal((await ids(word)).includes(later.id), false) // only the top four
})

test('GET /search/keypad gives one row per title and artist, playing favorite, then album copy, then lowest id', async () => {
  const w = madeUpWord()
  const { artist, song, ids, favorite } = await setup('keypad-copies')
  const compilation = await createAlbum('keypad-copies-compilation', artist.id)
  await db.updateTable('albums').set({ is_compilation: true }).where('id', '=', compilation.id).execute()
  const other = await createArtist('keypad-copies-other')

  await song(`Waterfall ${w}`, { albumId: compilation.id })
  const onAlbum = await song(`WATERFALL ${w}`)
  await song(`Waterfall ${w}`)
  const cover = await song(`Waterfall ${w}`, { artistId: other.id })

  const rows = await ids(`waterfall${w}`)
  assert.deepEqual([...rows].sort(), [onAlbum.id, cover.id].sort())

  const starred = await song(`waterfall ${w}`, { albumId: compilation.id })
  await favorite(starred.id)
  assert.deepEqual(await ids(`waterfall${w}`), [starred.id, cover.id])
})

// Songs are ranked on their letters before the rows are told apart by title.
test('GET /search/keypad gives titles that share their letters a row each, without crowding out others', async () => {
  const { song, ids, favorite } = await setup('keypad-sameletters')
  const w = madeUpWord()
  const plain = await song(`Dont ${w}`)
  const apostrophe = await song(`Don't ${w}`)
  const dotted = await song(`D.ont ${w}`)
  const longer = await song(`Dont ${w} Again`)
  const starred = await song(`Dont ${w} Ever`)
  await favorite(starred.id)

  const rows = await ids(`dont${w}`)
  assert.deepEqual(rows.slice(0, 3).sort(), [plain.id, apostrophe.id, dotted.id].sort())
  assert.deepEqual(rows.slice(3), [starred.id])
  assert.equal(rows.includes(longer.id), false)
})

test("GET /search/keypad ignores other users' favorites", async () => {
  const w = madeUpWord()
  const { song, ids } = await setup('keypad-otherfav')
  const first = await song(`Lantern ${w}`)
  const second = await song(`Lantern ${w}`)
  const other = await newUser('keypad-otherfav-other')
  await db.insertInto('favorites').values({ user_id: other.id, kind: 'track', target_id: second.id }).execute()
  assert.deepEqual(await ids(`lantern${w}`), [first.id])
})

test('GET /search/keypad hides unapproved tracks', async () => {
  const w = madeUpWord()
  const { song, ids } = await setup('keypad-unapproved')
  const hidden = await song(`Quartz ${w}`)
  const shown = await song(`Quartz ${w} Two`)
  await db.updateTable('tracks').set({ approved: false }).where('id', '=', hidden.id).execute()
  assert.deepEqual(await ids(`quartz${w}`), [shown.id])
})

test('GET /search/keypad ignores profileId, for songs and names', async () => {
  const { song, find, body, profile } = await setup('keypad-profile')
  const word = madeUpWord()
  const untagged = await song(`${word} song`, { tagged: false })
  const artist = await namedArtist(`${word} band`)
  for (const profileId of [profile.id, 999999999, 'junk']) {
    assert.deepEqual((await find(word, { profileId })).map((t) => t.id), [untagged.id], String(profileId))
    assert.deepEqual((await body(word, { profileId })).names.map((n) => n.id), [artist.id], String(profileId))
  }
})

test('GET /search/keypad returns tracks in the search track shape', async () => {
  const w = madeUpWord()
  const { artist, album, song, find } = await setup('keypad-shape')
  const track = await song(`Marigold ${w}`)
  const [row] = await find(`marigold${w}`)
  assert.equal(row.id, track.id)
  assert.equal(row.title, `Marigold ${w}`)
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
  const w = madeUpWord()
  const { song, find } = await setup('keypad-nolog')
  await song(`Juniper ${w}`)
  const newest = async () =>
    (await db.selectFrom('logs').select((eb) => eb.fn.max('id').as('id')).where('action', '=', 'search').executeTakeFirst())?.id ?? null
  const before = await newest()
  await find(`juniper${w}`)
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

test('tracks.title_keys drops symbols and punctuation that unaccent would turn into letters', async () => {
  const { song } = await setup('keypad-parity')
  const cases: [string, string][] = [
    ['Wait…What', 'wait what'], ['Wait‥What', 'wait what'], ['Wait․ What', 'wait what'], ['終わり。Start', 'start'],
    ['終わり｡Start', 'start'], ['Mr．X', 'mr x'], ['No﹒One', 'no one'], ['Wait︙What', 'wait what'],
    ['Love©Hate', 'love hate'], ['Love®Hate', 'love hate'], ['Fellini 8½', 'fellini 8'], ['1¼Mile', '1 mile'], ['Two⅓Three', 'two three'],
    ['R.E.M.', 'rem'], ['Don’t ‘Stop’', 'dont stop'], ["Rock'n'Roll", 'rocknroll'], ['AC/DC', 'ac dc'], ['Ænima (Œuvre)', 'aenima oeuvre'],
    ['Sigur Rós – Ágætis', 'sigur ros agaetis'], ['Beyonce\u0301', 'beyonce'], ['Łódź Đorđe Þór', 'lodz dorde thor'], ['Mø', 'mo'],
  ]
  for (const [title, keys] of cases) {
    const track = await song(title)
    const row = await db.selectFrom('tracks').select('title_keys').where('id', '=', track.id).executeTakeFirstOrThrow()
    assert.equal(row.title_keys, keys, title)
  }
})

// The names a search for `word` (one exact letter per tap) answers with.
const namesFor = async (word: string, user?: { id: number }) => {
  const res = await appWithUser(user ?? await newUser('keypad-names-user')).request(`/search/keypad?taps=${[...word].join(',')}`)
  assert.equal(res.status, 200)
  return (await res.json()).names as Name[]
}
const shown = (names: Name[]) => names.map((n) => n.name)

test('names match from any word, across breaks, punctuation and accents', async () => {
  const word = madeUpWord()
  const cases: [string, string][] = [
    [`The ${word}les`, `${word}les`],
    // Two letters from the one above, or its taps would near-match this too.
    [`The ${word}ttles`, `the${word}ttles`],
    [`Miles ${word}avis`, `${word}avis`],
    [`Ha ${word}miles`, `ha${word}miles`],
    [`AC/DC ${word}`, `acdc${word}`],
    [`R.E.M. ${word}`, `rem${word}`],
    [`Björk ${word}`, `bjork${word}`],
    [`Guns N’ ${word}oses`, `gunsn${word}oses`],
  ]
  for (const [name] of cases) await namedArtist(name)
  for (const [name, typed] of cases) assert.deepEqual(shown(await namesFor(typed)), [name], typed)
  // Not from the middle of a word.
  assert.deepEqual(await namesFor(`${word.slice(1)}les`), [])
})

test('names match whatever characters each tap covers', async () => {
  const word = madeUpWord()
  await namedArtist(`${word} 2`)
  const sets = ['aeiou0123456789', 'bcdfghjklm', 'npqrs', 'tvwxyz']
  const res = await appWithUser(await newUser('keypad-names-sets')).request(`/search/keypad?taps=${tapsFor(sets, `${word}2`)}`)
  assert.ok((await res.json()).names.some((n: Name) => n.name === `${word} 2`))
})

test('names rank whole name, then favorite, then start of name, then name', async () => {
  const word = madeUpWord()
  const user = await newUser('keypad-names-rank')
  await namedArtist(`Zed ${word}`)
  await namedArtist(`${word}ot`)
  await namedArtist(`${word}ey`)
  const young = await namedArtist(`Young ${word}`)
  await namedArtist(`The ${word}ots`)
  await namedArtist(word)
  await createFavorite(user.id, 'artist', young.id)

  const names = await namesFor(word, user)
  assert.deepEqual(shown(names), [word, `Young ${word}`, `${word}ey`, `${word}ot`])
  assert.deepEqual(names.map((n) => n.favorite), [false, true, false, false])
})

test('a leading "The" does not count against a whole-name match', async () => {
  const word = madeUpWord()
  const user = await newUser('keypad-names-the')
  const band = await namedArtist(`${word} Band`)
  await namedArtist(`The ${word}`)
  await createFavorite(user.id, 'artist', band.id)
  assert.deepEqual(shown(await namesFor(word, user)), [`The ${word}`, `${word} Band`])
})

test('names answer artists, albums and playlists, with subtitle and favorite', async () => {
  const word = madeUpWord()
  const user = await newUser('keypad-names-kinds')
  const artist = await namedArtist(`${word} a`)
  const album = await namedAlbum(`${word} b`, artist.id)
  const playlist = await namedPlaylist(`${word} c`)
  await createFavorite(user.id, 'album', album.id)
  await createFavorite(user.id, 'playlist', playlist.id)
  // Another kind's favorite with the same id must not count.
  await createFavorite(user.id, 'track', artist.id)
  const other = await newUser('keypad-names-kinds-other')
  await createFavorite(other.id, 'artist', artist.id)

  assert.deepEqual(await namesFor(word, user), [
    { kind: 'album', id: album.id, name: `${word} b`, subtitle: `${word} a`, favorite: true },
    { kind: 'playlist', id: playlist.id, name: `${word} c`, subtitle: '', favorite: true },
    { kind: 'artist', id: artist.id, name: `${word} a`, subtitle: '', favorite: false },
  ])
})

test('artists with songs only on _Singles or compilations are found', async () => {
  const word = madeUpWord()
  const guest = await namedArtist(`${word} guest`) // on someone else's compilation
  const single = await namedArtist(`${word} single`, { song: false })
  await namedAlbum('_Singles', single.id)
  assert.deepEqual((await namesFor(word)).map((n) => n.id), [guest.id, single.id])
})

test('an album artist with no track of their own is found', async () => {
  const word = madeUpWord()
  const owner = await namedArtist(`${word} owner`, { song: false })
  const album = await namedAlbum(`${madeUpWord()} album`, owner.id, { song: false })
  const guest = await namedArtist(`${madeUpWord()} guest`, { song: false })
  await createTrack('keypad-named', album.id, guest.id)
  assert.deepEqual((await namesFor(word)).map((n) => n.id), [owner.id])
})

test('names leave out what has no approved track, _Singles and auto-generated playlists', async () => {
  const word = madeUpWord()
  const idle = await namedArtist(`${word} idle`, { song: false })
  const pending = await namedArtist(`${word} pending`, { song: false })
  await namedAlbum(`${word} unapproved`, pending.id, { approved: false })
  await namedAlbum(`${word} empty`, idle.id, { song: false })
  await namedPlaylist(`${word} auto`, { auto: true })
  assert.deepEqual(await namesFor(word), [])

  const artist = await namedArtist(`${madeUpWord()} maker`)
  const singles = await namedAlbum('_Singles', artist.id)
  const res = await appWithUser(await newUser('keypad-names-singles')).request('/search/keypad?taps=s,i,n,g,l,e,s')
  assert.equal((await res.json()).names.some((n: Name) => n.kind === 'album' && n.id === singles.id), false)
})

test('name keys follow new and renamed rows, and split words as the browser does', async () => {
  const titles = ["  R.E.M. — Don't Stop (Björk’s Smørrebrød & Œuvre) ", 'Wait…What', 'Love©Hate 8½', 'Łódź Đorđe Þór']
  const expected = ['rem dont stop bjorks smorrebrod oeuvre', 'wait what', 'love hate 8', 'lodz dorde thor']
  const artist = await namedArtist('start', { song: false })
  const album = await namedAlbum('start', artist.id, { song: false })
  const playlist = await namedPlaylist('start')
  for (const [i, title] of titles.entries()) {
    await db.updateTable('artists').set({ name: title }).where('id', '=', artist.id).execute()
    await db.updateTable('albums').set({ title }).where('id', '=', album.id).execute()
    await db.updateTable('playlists').set({ name: title }).where('id', '=', playlist.id).execute()
    const keys = await Promise.all([
      db.selectFrom('artists').select('name_keys as keys').where('id', '=', artist.id).executeTakeFirstOrThrow(),
      db.selectFrom('albums').select('title_keys as keys').where('id', '=', album.id).executeTakeFirstOrThrow(),
      db.selectFrom('playlists').select('name_keys as keys').where('id', '=', playlist.id).executeTakeFirstOrThrow(),
    ])
    assert.deepEqual(keys.map((row) => row.keys), [expected[i], expected[i], expected[i]], title)
  }
})

// Near matches (#113): with six taps or more, one tap missing from between the
// first and last still finds the row.

// `word` with a letter it doesn't have added inside, so the taps for `word` miss
// exactly one character of the result.
const nearOf = (word: string, extra = 'a') => word.slice(0, 5) + extra + word.slice(5)

test('a skipped tap still finds the artist', async () => {
  const user = await newUser('keypad-near-real')
  const sets = await appSets()
  const bands = {
    james: await namedArtist('James Brown'),
    junior: await namedArtist('Junior Brown/Red Simpson'),
    dead: await namedArtist('Grateful Dead'),
  }
  const cases: [string, { id: number }][] = [
    ['jaesbrown', bands.james], ['juiorbrown', bands.junior], ['grateul', bands.dead], ['gratefl', bands.dead],
  ]
  for (const [typed, band] of cases) {
    const res = await appWithUser(user).request(`/search/keypad?taps=${tapsFor(sets, typed)}`)
    const names = (await res.json()).names as Name[]
    assert.ok(names.some((n) => n.kind === 'artist' && n.id === band.id), typed)
  }
})

test('a skipped tap finds albums, playlists and songs', async () => {
  const w = madeUpWord()
  const { song, body } = await setup('keypad-near-kinds')
  const artist = await namedArtist(`${madeUpWord()} maker`)
  const album = await namedAlbum(`${nearOf(w)} record`, artist.id)
  const playlist = await namedPlaylist(`${nearOf(w)} list`)
  const track = await song(`${nearOf(w)} tune`)
  const res = await body(w)
  assert.deepEqual(res.names.map((n) => [n.kind, n.id]), [['playlist', playlist.id], ['album', album.id]])
  assert.deepEqual(res.tracks.map((t) => t.id), [track.id])
  assert.deepEqual(Object.keys(res.names[0]).sort(), ['favorite', 'id', 'kind', 'name', 'subtitle'])
})

test('exact names come before near ones, which rank whole, favorite, start, then name', async () => {
  const w = madeUpWord()
  const user = await newUser('keypad-near-names-rank')
  await namedArtist(`Zed ${w}`)
  await namedArtist(`Yo ${nearOf(w)}`)
  await namedArtist(`${nearOf(w)} x`)
  const starred = await namedArtist(`Young ${nearOf(w)}`)
  await namedArtist(nearOf(w))
  await createFavorite(user.id, 'artist', starred.id)
  assert.deepEqual(shown(await namesFor(w, user)), [`Zed ${w}`, nearOf(w), `Young ${nearOf(w)}`, `${nearOf(w)} x`])
})

test('exact songs come before near ones, which rank whole, favorite, start, then title', async () => {
  const w = madeUpWord()
  const { song, ids, favorite } = await setup('keypad-near-songs-rank')
  const exact = await song(`Zed ${w}`)
  const later = await song(`Yo ${nearOf(w)}`)
  const start = await song(`${nearOf(w)} x`)
  const starred = await song(`Young ${nearOf(w)}`)
  const whole = await song(nearOf(w))
  await favorite(starred.id)
  assert.deepEqual(await ids(w), [exact.id, whole.id, starred.id, start.id])
  assert.equal((await ids(w)).includes(later.id), false)
})

test('a row that matches both ways appears once', async () => {
  const w = madeUpWord()
  const { song, body } = await setup('keypad-near-once')
  const artist = await namedArtist(`${w} ${nearOf(w)}`)
  const track = await song(`${w} ${nearOf(w)}`)
  const res = await body(w)
  assert.deepEqual(res.names.map((n) => n.id), [artist.id])
  assert.deepEqual(res.tracks.map((t) => t.id), [track.id])
})

test('names and songs are filled separately', async () => {
  const w = madeUpWord()
  const { song, body } = await setup('keypad-near-groups')
  for (const n of [1, 2, 3, 4]) await namedArtist(`${w} ${n}`)
  await namedArtist(`${nearOf(w)} near`)
  const track = await song(`${nearOf(w)} near`)
  const res = await body(w)
  assert.deepEqual(res.names.map((n) => n.name), [1, 2, 3, 4].map((n) => `${w} ${n}`))
  assert.deepEqual(res.tracks.map((t) => t.id), [track.id])

  const other = madeUpWord()
  const songs = []
  for (const n of [1, 2, 3, 4]) songs.push(await song(`${other} ${n}`))
  await song(`${nearOf(other)} near`)
  const band = await namedArtist(`${nearOf(other)} near`)
  const reversed = await body(other)
  assert.deepEqual(reversed.tracks.map((t) => t.id), songs.map((s) => s.id))
  assert.deepEqual(reversed.names.map((n) => n.id), [band.id])
})

test('five taps find no near matches, six do', async () => {
  const w = madeUpWord().slice(0, 6)
  const { song, body } = await setup('keypad-near-min')
  const name = `${w.slice(0, 3)}a${w.slice(3)}`
  const artist = await namedArtist(name)
  const track = await song(name)
  const five = await body(w.slice(0, 5))
  assert.deepEqual([five.names, five.tracks], [[], []])
  const six = await body(w)
  assert.deepEqual(six.names.map((n) => n.id), [artist.id])
  assert.deepEqual(six.tracks.map((t) => t.id), [track.id])
})

test('a missing first tap, or two missing taps, find nothing', async () => {
  const w = madeUpWord()
  const { song, body } = await setup('keypad-near-limits')
  await namedArtist(w)
  await song(w)
  const twoGaps = w.slice(0, 2) + w.slice(3, 6) + w.slice(7)
  const twoTogether = w.slice(0, 3) + w.slice(5)
  for (const typed of [w.slice(1), twoGaps, twoTogether]) {
    const res = await body(typed)
    assert.deepEqual([res.names, res.tracks], [[], []], typed)
  }
})

test('near matches work from whatever characters each tap covers', async () => {
  const w = madeUpWord()
  const sets = ['aeiou0123456789', 'bcdfghjklm', 'npqrs', 'tvwxyz']
  const { song, body } = await setup('keypad-near-sets')
  const artist = await namedArtist(`${w}9 band`)
  const track = await song(`${w}9 tune`)
  // The second character is the one skipped.
  const res = await body(`${w[0]}${w.slice(2)}9`, { sets })
  assert.ok(res.names.some((n) => n.id === artist.id))
  assert.ok(res.tracks.some((t) => t.id === track.id))
})

// The near query narrows the rows on half of the taps first, so try every place
// a tap can be skipped, with an even and an odd number of taps.
test('a tap skipped anywhere between the first and last is forgiven', async () => {
  const { song, body } = await setup('keypad-near-anywhere')
  for (const length of [7, 8]) {
    const w = madeUpWord().slice(0, length)
    const artist = await namedArtist(`${w.slice(0, 3)} ${w.slice(3)}`)
    const track = await song(`${w.slice(0, 3)} ${w.slice(3)}`)
    for (let skip = 1; skip < length - 1; skip++) {
      const typed = w.slice(0, skip) + w.slice(skip + 1)
      const res = await body(typed)
      assert.ok(res.names.some((n) => n.id === artist.id), `${w} as ${typed}`)
      assert.ok(res.tracks.some((t) => t.id === track.id), `${w} as ${typed}`)
    }
  }
})

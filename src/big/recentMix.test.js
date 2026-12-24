import { mixRecent } from './recentMix';
import { RECENT_ROWS, RECENT_PER_KIND } from './bigConfig';

// A repeatable random source (mulberry32).
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const range = (n, from = 1) => Array.from({ length: n }, (_, i) => from + i);
const album = (id, artist = { id: 100 + id, name: `Artist ${id}` }) => ({ id, title: `Album ${id}`, artist });
const named = (kind) => (id) => ({ id, name: `${kind} ${id}` });

const lists = (n) => ({
  addedAlbums: range(n).map((id) => album(id)),
  playedAlbums: range(n, 50).map((id) => album(id)),
  playlists: range(n).map(named('Playlist')),
  collections: range(n).map(named('Collection')),
});

const countByKind = (rows) => rows.reduce((counts, row) => {
  const { kind } = row.target;
  return { ...counts, [kind]: (counts[kind] ?? 0) + 1 };
}, {});
const keys = (rows) => rows.map((r) => r.key);

test('takes 3 of each kind, 12 rows in all', () => {
  expect([RECENT_ROWS, RECENT_PER_KIND]).toEqual([12, 3]);
  for (const seed of range(20)) {
    const rows = mixRecent(lists(30), seeded(seed));
    expect(rows).toHaveLength(12);
    expect(countByKind(rows)).toEqual({ artist: 3, album: 3, playlist: 3, collection: 3 });
  }
});

test('mixes the kinds together rather than grouping them', () => {
  const kinds = mixRecent(lists(30), seeded(1)).map((r) => r.target.kind);
  expect(kinds).not.toEqual([...kinds].sort());
});

test('fills the gap from the other kinds when one is short', () => {
  const rows = mixRecent({ ...lists(30), collections: [named('Collection')(1)], playlists: [] }, seeded(1));
  expect(rows).toHaveLength(12);
  expect(countByKind(rows).collection).toBe(1);
  expect(countByKind(rows).playlist).toBeUndefined();
  expect(countByKind(rows).album).toBeGreaterThanOrEqual(3);
  expect(countByKind(rows).artist).toBeGreaterThanOrEqual(3);
});

test('shows everything once when there is less than a full list', () => {
  const rows = mixRecent(lists(1), seeded(1));
  expect(keys(rows).sort()).toEqual(
    ['album:1', 'album:50', 'artist:101', 'artist:150', 'collection:1', 'playlist:1'],
  );
});

test('nothing appears twice, even when added and played, or repeated in a list', () => {
  const both = [album(1), album(2), album(3, album(1).artist)];
  for (const seed of range(20)) {
    const rows = mixRecent({
      addedAlbums: both,
      playedAlbums: both,
      playlists: [named('Playlist')(1), named('Playlist')(1)],
      collections: [named('Collection')(1), named('Collection')(1)],
    }, seeded(seed));
    expect(keys(rows).sort()).toEqual(
      ['album:1', 'album:2', 'album:3', 'artist:101', 'artist:102', 'collection:1', 'playlist:1'],
    );
  }
});

test.each(['Various Artists', 'various artists', ' Various '])(
  '"%s" never appears as an artist, though its albums do',
  (name) => {
    const rows = mixRecent({ addedAlbums: [album(1, { id: 161, name })] }, seeded(1));
    expect(rows).toEqual([
      { key: 'album:1', title: 'Album 1', subtitle: `Album · ${name}`, target: { kind: 'album', id: 1 } },
    ]);
  },
);

test('labels each row with its kind, and albums with their artist', () => {
  const rows = mixRecent({
    addedAlbums: [album(1)],
    playlists: [{ id: 2, name: 'Beach Day' }],
    collections: [{ id: 3, name: 'Summer' }],
  }, seeded(1));
  expect(rows.map((r) => [r.title, r.subtitle]).sort()).toEqual([
    ['Album 1', 'Album · Artist 1'],
    ['Artist 1', 'Artist'],
    ['Beach Day', 'Playlist'],
    ['Summer', 'Collection'],
  ]);
});

test('survives missing lists, entries, artists and names', () => {
  const rows = mixRecent({
    addedAlbums: [null, { id: 1, title: null, artist: null }, { title: 'No id' }],
    playedAlbums: [{ id: 2, title: 'Anon', artist: { id: null, name: null } }],
    playlists: [{ id: 3 }],
  }, seeded(1));
  expect(rows.map((r) => [r.key, r.title, r.subtitle]).sort()).toEqual([
    ['album:1', 'Untitled', 'Album'],
    ['album:2', 'Anon', 'Album'],
    ['playlist:3', 'Untitled', 'Playlist'],
  ]);
});

test('the same random source repeats a mix; a different one changes it', () => {
  expect(keys(mixRecent(lists(30), seeded(1)))).toEqual(keys(mixRecent(lists(30), seeded(1))));
  expect(keys(mixRecent(lists(30), seeded(1)))).not.toEqual(keys(mixRecent(lists(30), seeded(2))));
});

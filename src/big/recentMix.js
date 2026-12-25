// Big Buttons' Recent list: a random handful of recently added and recently
// played things to queue.
import { KIND_LABEL, RECENT_ROWS, RECENT_PER_KIND } from './bigConfig';

// The placeholder artist compilations belong to; nobody wants to shuffle it.
const VARIOUS_ARTISTS_RE = /^\s*various( artists)?\s*$/i;

export const shuffle = (items, random = Math.random) => {
  const mixed = [...items];
  for (let i = mixed.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j], mixed[i]];
  }
  return mixed;
};

// One row per id, skipping anything that couldn't be played.
const rowsOf = (kind, items, title, subtitle = () => KIND_LABEL[kind]) => {
  const rows = new Map();
  items.forEach((item) => {
    if (item?.id == null || rows.has(item.id)) return;
    rows.set(item.id, {
      key: `${kind}:${item.id}`,
      title: title(item) || 'Untitled',
      subtitle: subtitle(item),
      target: { kind, id: item.id },
    });
  });
  return [...rows.values()];
};

// Up to RECENT_PER_KIND of each kind, with any shortfall filled from whatever
// is left, in random order.
export const mixRecent = (
  { addedAlbums = [], playedAlbums = [], playlists = [], collections = [] },
  random = Math.random,
) => {
  const albums = [...addedAlbums, ...playedAlbums];
  const artists = albums
    .map((album) => album?.artist)
    .filter((artist) => artist?.name && !VARIOUS_ARTISTS_RE.test(artist.name));
  const kinds = [
    rowsOf('artist', artists, (a) => a.name),
    rowsOf('album', albums, (a) => a.title,
      (a) => [KIND_LABEL.album, a.artist?.name].filter(Boolean).join(' · ')),
    rowsOf('playlist', playlists, (p) => p.name),
    rowsOf('collection', collections, (c) => c.name),
  ].map((rows) => shuffle(rows, random));

  const picked = kinds.flatMap((rows) => rows.slice(0, RECENT_PER_KIND));
  const spare = shuffle(kinds.flatMap((rows) => rows.slice(RECENT_PER_KIND)), random);
  return shuffle([...picked, ...spare.slice(0, RECENT_ROWS - picked.length)], random);
};

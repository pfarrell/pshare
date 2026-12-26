// Big Buttons mode (#90 prototype): everything Pat may want to change while
// trying it on the phone lives here. None of the counts are settled.

// How long Exit ignores taps after a return to the tiles. It shares a corner
// with Back, so a double tap on Back must not leave Big Buttons.
export const EXIT_GUARD_MS = 500;

// Result rows in range search: artists, albums and playlists on top, songs
// below. Each row keeps its place; unused rows stay blank, and neither group
// uses the other's.
export const NAME_ROWS = 2;
export const SONG_ROWS = 2;
// Songs are searched on the server, from this many taps.
export const SONG_MIN_TAPS = 2;
// GET /search/keypad rejects more; no title needs this many to be the only match.
export const SONG_MAX_TAPS = 64;

// Main screen tiles, in fixed reading order.
export const TILE_COLUMNS = 2;
export const TILES = ['playPause', 'search', 'back', 'next', 'recent', 'favorites'];

// What a row is, as Favorites and Recent label it.
export const KIND_LABEL = { artist: 'Artist', album: 'Album', track: 'Track', playlist: 'Playlist', collection: 'Collection' };

// Recent: how many of each list to load, how many rows to show, and how many
// of those each kind (artist, album, playlist, collection) gets.
export const RECENT_FETCH_SIZE = 30;
export const RECENT_ROWS = 12;
export const RECENT_PER_KIND = 3;
// A list that takes longer than this counts as failed, so it can't stall the rest.
export const RECENT_TIMEOUT_MS = 10000;

// Letter-range layouts. `chars` is every character a button stands for; digits
// share the first button.
export const LAYOUTS = {
  4: {
    columns: 2,
    ranges: [
      { label: 'A–F', extra: '0–9', chars: 'abcdef0123456789' },
      { label: 'G–L', chars: 'ghijkl' },
      { label: 'M–R', chars: 'mnopqr' },
      { label: 'S–Z', chars: 'stuvwxyz' },
    ],
  },
  6: {
    columns: 2,
    ranges: [
      { label: 'A–D', extra: '0–9', chars: 'abcd0123456789' },
      { label: 'E–H', chars: 'efgh' },
      { label: 'I–L', chars: 'ijkl' },
      { label: 'M–P', chars: 'mnop' },
      { label: 'Q–T', chars: 'qrst' },
      { label: 'U–Z', chars: 'uvwxyz' },
    ],
  },
};

export const DEFAULT_LAYOUT = 4;

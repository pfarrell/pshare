import { create } from 'zustand';
import { apiService } from '../services/api';

// The names range search matches against, loaded in the browser from existing
// endpoints: every library album (with its artist), playlists and favorites.
export const ALBUM_PAGE_SIZE = 200;
const NAMED_KINDS = ['artist', 'album', 'playlist'];

const toItem = (kind, entity, favorite = false) => ({
  kind,
  id: entity.id,
  name: (kind === 'album' ? entity.title : entity.name) ?? '',
  subtitle: kind === 'album' ? entity.artist?.name ?? '' : '',
  favorite,
});

export const buildItems = ({ albums, playlists, favorites, includeOtherFavorites }) => {
  const items = new Map();
  const add = (kind, entity) => {
    if (entity?.id == null) return;
    const item = toItem(kind, entity);
    if (item.name) items.set(`${kind}:${item.id}`, item);
  };
  albums.forEach((album) => {
    add('album', album);
    add('artist', album.artist);
  });
  playlists.forEach((playlist) => add('playlist', playlist));
  favorites.forEach(({ kind, item }) => {
    if (!NAMED_KINDS.includes(kind) || !item) return;
    const key = `${kind}:${item.id}`;
    if (!items.has(key)) {
      if (!includeOtherFavorites) return;
      add(kind, item);
    }
    const found = items.get(key);
    if (found) found.favorite = true;
  });
  return [...items.values()];
};

// What the last load fetched, kept so favorites can be refreshed on their own.
let loaded = { albums: [], playlists: [], favorites: [] };

export const useBigLibraryStore = create((set, get) => ({
  key: null,
  items: [],
  status: 'idle', // idle | loading | ready | error

  // Loads names once per user and profile filter, page by page; favorites are
  // fetched again on every call.
  load: async (userId, profileId = null) => {
    const key = `${userId}:${profileId ?? ''}`;
    const { key: loadedKey, status } = get();
    if (key === loadedKey && status === 'loading') return;
    if (key === loadedKey && status === 'ready') {
      try {
        const { data } = await apiService.getFavorites();
        // A filter switched away and back again may still be reloading.
        if (get().key !== key || get().status !== 'ready' || !Array.isArray(data)) return;
        loaded = { ...loaded, favorites: data };
        set({ items: buildItems({ ...loaded, includeOtherFavorites: !profileId }) });
      } catch (error) {
        console.error('Failed to refresh favorites:', error);
      }
      return;
    }
    // A retry keeps what already loaded until something newer replaces it.
    const previous = key === loadedKey ? get().items : [];
    set({ key, items: previous, status: 'loading' });

    const albums = [];
    let playlists = [];
    // Kept on a retry, so a failed favorites request doesn't drop the stars.
    let favorites = key === loadedKey ? loaded.favorites : [];
    let failed = false;
    const publish = (nextStatus) => {
      if (get().key !== key) return;
      loaded = { albums, playlists, favorites };
      let items = buildItems({ ...loaded, includeOtherFavorites: !profileId });
      if (nextStatus !== 'ready' && previous.length) {
        const merged = new Map([...previous, ...items].map((item) => [`${item.kind}:${item.id}`, item]));
        items = [...merged.values()];
      }
      set({ items, status: nextStatus });
    };
    const attempt = async (request, fallback = []) => {
      try {
        const { data } = await request();
        if (!Array.isArray(data)) throw new Error('Unexpected response');
        return data;
      } catch (error) {
        console.error('Failed to load search names:', error);
        failed = true;
        return fallback;
      }
    };

    [playlists, favorites] = await Promise.all([
      attempt(() => apiService.getPlaylists(profileId)),
      attempt(() => apiService.getFavorites(), favorites),
    ]);
    publish('loading');

    let page;
    do {
      page = await attempt(() => apiService.getNewestAlbums(ALBUM_PAGE_SIZE, albums.length, profileId));
      albums.push(...page);
      publish('loading');
    } while (page.length === ALBUM_PAGE_SIZE && get().key === key);

    publish(failed ? 'error' : 'ready');
  },
}));

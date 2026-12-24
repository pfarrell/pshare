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

export const useBigLibraryStore = create((set, get) => ({
  key: null,
  items: [],
  status: 'idle', // idle | loading | ready | error

  // Loads once per user and profile filter; results appear page by page.
  load: async (userId, profileId = null) => {
    const key = `${userId}:${profileId ?? ''}`;
    const { key: loadedKey, status } = get();
    if (key === loadedKey && (status === 'loading' || status === 'ready')) return;
    set({ key, items: key === loadedKey ? get().items : [], status: 'loading' });

    const albums = [];
    let playlists = [];
    let favorites = [];
    let failed = false;
    const publish = (nextStatus) => {
      if (get().key !== key) return;
      set({
        items: buildItems({ albums, playlists, favorites, includeOtherFavorites: !profileId }),
        status: nextStatus,
      });
    };
    const attempt = async (request) => {
      try {
        const { data } = await request();
        if (!Array.isArray(data)) throw new Error('Unexpected response');
        return data;
      } catch (error) {
        console.error('Failed to load search names:', error);
        failed = true;
        return [];
      }
    };

    [playlists, favorites] = await Promise.all([
      attempt(() => apiService.getPlaylists(profileId)),
      attempt(() => apiService.getFavorites()),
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

import { create } from 'zustand';

// Artist page album order: 'release' (newest release first) or 'added'
// (most recently added to P·Share first).
const STORAGE_KEY = 'artist-album-sort';

export const useArtistAlbumSortStore = create((set) => ({
  sort: localStorage.getItem(STORAGE_KEY) === 'added' ? 'added' : 'release',
  setSort: (sort) => {
    localStorage.setItem(STORAGE_KEY, sort);
    set({ sort });
  },
}));

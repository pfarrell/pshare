import { create } from 'zustand';

// Collections page filter: 'all', 'collections' (real collections only) or
// 'albums' (only the large compilation albums listed alongside them).
const STORAGE_KEY = 'collections-filter';
const VALUES = ['all', 'collections', 'albums'];

const stored = localStorage.getItem(STORAGE_KEY);

export const useCollectionsFilterStore = create((set) => ({
  filter: VALUES.includes(stored) ? stored : 'all',
  setFilter: (filter) => {
    localStorage.setItem(STORAGE_KEY, filter);
    set({ filter });
  },
}));

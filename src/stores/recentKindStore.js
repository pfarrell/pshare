import { create } from 'zustand';

// Recent page choice: recently added albums ('uploads') or recently played
// ones ('plays').
const STORAGE_KEY = 'recent-kind';
const VALUES = ['uploads', 'plays'];

const stored = localStorage.getItem(STORAGE_KEY);

export const useRecentKindStore = create((set) => ({
  kind: VALUES.includes(stored) ? stored : 'uploads',
  setKind: (kind) => {
    localStorage.setItem(STORAGE_KEY, kind);
    set({ kind });
  },
}));

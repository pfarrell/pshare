import { create } from 'zustand';

// Nothing is kept across a page reload: every search starts empty.
export const useBigSearchStore = create((set, get) => ({
  taps: [],
  tap: (range) => set({ taps: [...get().taps, range] }),
  undo: () => set({ taps: get().taps.slice(0, -1) }),
  clear: () => set({ taps: [] }),
}));

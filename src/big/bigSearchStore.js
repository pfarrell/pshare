import { create } from 'zustand';
import { DEFAULT_LAYOUT, LAYOUTS } from './bigConfig';

// Only the chosen layout is kept across a page reload. The taps are not: every
// search starts empty.
export const STORAGE_KEY = 'big-search';

const emptyTaps = () => Object.fromEntries(Object.keys(LAYOUTS).map((id) => [id, []]));

const readLayout = () => {
  try {
    const { layout } = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
    if (LAYOUTS[layout]) return layout;
  } catch {
    // Unreadable storage starts on the default layout.
  }
  return DEFAULT_LAYOUT;
};

export const useBigSearchStore = create((set, get) => ({
  layout: readLayout(),
  taps: [],
  otherTaps: emptyTaps(),
  tap: (range) => set({ taps: [...get().taps, range] }),
  undo: () => set({ taps: get().taps.slice(0, -1) }),
  clear: () => set({ taps: [] }),
  // A new search: every layout's taps go.
  reset: () => set({ taps: [], otherTaps: emptyTaps() }),
  // Taps mean different letters in another layout, so while search is open each
  // layout keeps its own: switching back and forth loses nothing.
  setLayout: (next) => {
    const { layout, taps, otherTaps } = get();
    if (!LAYOUTS[next] || next === layout) return;
    set({ layout: next, taps: otherTaps[next] ?? [], otherTaps: { ...otherTaps, [layout]: taps } });
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ layout: next }));
    } catch {
      // Not being able to remember the layout must not stop the switch.
    }
  },
}));

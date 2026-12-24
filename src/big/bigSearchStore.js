import { create } from 'zustand';
import { DEFAULT_LAYOUT, LAYOUTS } from './bigConfig';

// The search in progress is kept in localStorage: a locked phone may reload the
// page, and a half-typed search has to still be there at the next stop.
export const STORAGE_KEY = 'big-search';

const readStored = () => {
  try {
    const { layout, taps } = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
    const ranges = LAYOUTS[layout]?.ranges;
    if (ranges && Array.isArray(taps) && taps.every((tap) => Number.isInteger(tap) && ranges[tap])) {
      return { layout, taps };
    }
  } catch {
    // Unreadable storage starts a fresh search.
  }
  return { layout: DEFAULT_LAYOUT, taps: [] };
};

export const useBigSearchStore = create((set, get) => {
  const save = (next) => {
    set(next);
    const { layout, taps } = get();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ layout, taps }));
    } catch {
      // Not being able to remember a search must not stop it working.
    }
  };
  return {
    ...readStored(),
    tap: (range) => save({ taps: [...get().taps, range] }),
    undo: () => save({ taps: get().taps.slice(0, -1) }),
    clear: () => save({ taps: [] }),
    // Taps mean different letters in another layout, so switching starts over.
    setLayout: (layout) => {
      if (LAYOUTS[layout] && layout !== get().layout) save({ layout, taps: [] });
    },
  };
});

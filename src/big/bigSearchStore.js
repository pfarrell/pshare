import { create } from 'zustand';
import { DEFAULT_LAYOUT, LAYOUTS } from './bigConfig';

// The search in progress is kept in localStorage: a locked phone may reload the
// page, and a half-typed search has to still be there at the next stop.
export const STORAGE_KEY = 'big-search';

const emptyTaps = () => Object.fromEntries(Object.keys(LAYOUTS).map((id) => [id, []]));

const readStored = () => {
  const fresh = { layout: DEFAULT_LAYOUT, taps: [], otherTaps: emptyTaps() };
  try {
    const { layout, taps, otherTaps } = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
    const valid = (id, list) =>
      Array.isArray(list) && list.every((tap) => Number.isInteger(tap) && LAYOUTS[id].ranges[tap]);
    if (LAYOUTS[layout] && valid(layout, taps)) {
      Object.keys(fresh.otherTaps).forEach((id) => {
        if (valid(id, otherTaps?.[id])) fresh.otherTaps[id] = otherTaps[id];
      });
      return { ...fresh, layout, taps };
    }
  } catch {
    // Unreadable storage starts a fresh search.
  }
  return fresh;
};

export const useBigSearchStore = create((set, get) => {
  const save = (next) => {
    set(next);
    const { layout, taps, otherTaps } = get();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ layout, taps, otherTaps }));
    } catch {
      // Not being able to remember a search must not stop it working.
    }
  };
  return {
    ...readStored(),
    tap: (range) => save({ taps: [...get().taps, range] }),
    undo: () => save({ taps: get().taps.slice(0, -1) }),
    clear: () => save({ taps: [] }),
    // Taps mean different letters in another layout, so each layout keeps its
    // own search: switching back and forth loses nothing.
    setLayout: (next) => {
      const { layout, taps, otherTaps } = get();
      if (!LAYOUTS[next] || next === layout) return;
      save({ layout: next, taps: otherTaps[next] ?? [], otherTaps: { ...otherTaps, [layout]: taps } });
    },
  };
});

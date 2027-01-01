import { vi } from 'vitest';

const fresh = async () => {
  vi.resetModules();
  return (await import('./bigSearchStore')).useBigSearchStore;
};

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

test('undo and clear step back', async () => {
  const store = await fresh();
  store.getState().tap(0);
  store.getState().tap(3);
  store.getState().undo();
  expect(store.getState().taps).toEqual([0]);
  store.getState().clear();
  expect(store.getState().taps).toEqual([]);
});

test('storage is neither read nor written, so an old saved layout is left alone', async () => {
  const stored = '{"layout":6,"taps":[5]}';
  localStorage.setItem('big-search', stored);
  const read = vi.spyOn(Storage.prototype, 'getItem');
  const write = vi.spyOn(Storage.prototype, 'setItem');
  const store = await fresh();
  store.getState().tap(2);
  expect(store.getState().taps).toEqual([2]);
  expect(read).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  read.mockRestore();
  expect(localStorage.getItem('big-search')).toBe(stored);
});

import { vi } from 'vitest';

const fresh = async () => {
  vi.resetModules();
  return (await import('./bigSearchStore')).useBigSearchStore;
};

beforeEach(() => localStorage.clear());

test('taps, undo and clear are remembered across a page reload', async () => {
  let store = await fresh();
  store.getState().tap(0);
  store.getState().tap(3);
  store = await fresh();
  expect(store.getState().taps).toEqual([0, 3]);
  store.getState().undo();
  expect((await fresh()).getState().taps).toEqual([0]);
  store.getState().clear();
  expect((await fresh()).getState().taps).toEqual([]);
});

test('each layout keeps its own search, also across a reload', async () => {
  const store = await fresh();
  store.getState().tap(1);
  store.getState().setLayout(4);
  expect(store.getState().taps).toEqual([1]);
  store.getState().setLayout(6);
  expect(store.getState()).toMatchObject({ layout: 6, taps: [] });
  store.getState().tap(5);
  store.getState().setLayout(9);
  expect(store.getState().layout).toBe(6);
  const reloaded = await fresh();
  reloaded.getState().setLayout(4);
  expect(reloaded.getState().taps).toEqual([1]);
  reloaded.getState().setLayout(6);
  expect(reloaded.getState().taps).toEqual([5]);
});

test.each([
  'not json',
  'null',
  '{"layout":9,"taps":[0]}',
  '{"layout":4,"taps":[7]}',
  '{"layout":4,"taps":"00"}',
])('unusable stored value %s starts a fresh search', async (stored) => {
  localStorage.setItem('big-search', stored);
  expect((await fresh()).getState()).toMatchObject({ layout: 4, taps: [] });
});

test('a storage failure does not stop the search', async () => {
  const store = await fresh();
  const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
  store.getState().tap(2);
  expect(store.getState().taps).toEqual([2]);
  spy.mockRestore();
});

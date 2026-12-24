import { vi } from 'vitest';

const fresh = async () => {
  vi.resetModules();
  return (await import('./bigSearchStore')).useBigSearchStore;
};

beforeEach(() => localStorage.clear());

test('undo and clear step back, and reset empties both layouts', async () => {
  const store = await fresh();
  store.getState().tap(0);
  store.getState().tap(3);
  store.getState().undo();
  expect(store.getState().taps).toEqual([0]);
  store.getState().clear();
  expect(store.getState().taps).toEqual([]);
  store.getState().tap(1);
  store.getState().setLayout(6);
  store.getState().tap(5);
  store.getState().reset();
  expect(store.getState()).toMatchObject({ layout: 6, taps: [] });
  store.getState().setLayout(4);
  expect(store.getState().taps).toEqual([]);
});

test('each layout keeps its own search while the page stays loaded', async () => {
  const store = await fresh();
  store.getState().tap(1);
  store.getState().setLayout(6);
  expect(store.getState()).toMatchObject({ layout: 6, taps: [] });
  store.getState().tap(5);
  store.getState().setLayout(9);
  expect(store.getState().layout).toBe(6);
  store.getState().setLayout(4);
  expect(store.getState().taps).toEqual([1]);
  store.getState().setLayout(6);
  expect(store.getState().taps).toEqual([5]);
});

test('a reload restores the layout and no taps, and only the layout is stored', async () => {
  let store = await fresh();
  store.getState().setLayout(6);
  store.getState().tap(5);
  expect(JSON.parse(localStorage.getItem('big-search'))).toEqual({ layout: 6 });
  store = await fresh();
  expect(store.getState()).toMatchObject({ layout: 6, taps: [] });
  store.getState().setLayout(4);
  expect(store.getState().taps).toEqual([]);
});

test('taps saved in the old stored format are ignored, but its layout is kept', async () => {
  localStorage.setItem('big-search', '{"layout":6,"taps":[0,1],"otherTaps":{"4":[2],"6":[]}}');
  const store = await fresh();
  expect(store.getState()).toMatchObject({ layout: 6, taps: [] });
  store.getState().setLayout(4);
  expect(store.getState().taps).toEqual([]);
});

test.each([
  'not json',
  'null',
  '{"layout":9}',
])('unusable stored value %s starts on the default layout', async (stored) => {
  localStorage.setItem('big-search', stored);
  expect((await fresh()).getState()).toMatchObject({ layout: 4, taps: [] });
});

test('a storage failure does not stop the search', async () => {
  const store = await fresh();
  const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
  store.getState().setLayout(6);
  store.getState().tap(2);
  expect(store.getState()).toMatchObject({ layout: 6, taps: [2] });
  spy.mockRestore();
});

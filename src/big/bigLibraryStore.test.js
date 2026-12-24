import { vi } from 'vitest';
import { useBigLibraryStore, ALBUM_PAGE_SIZE } from './bigLibraryStore';
import { apiService } from '../services/api';

vi.mock('../services/api', () => ({
  apiService: { getNewestAlbums: vi.fn(), getPlaylists: vi.fn(), getFavorites: vi.fn() },
}));

const album = (id) => ({ id, title: `Album ${id}`, artist: { id: 1000, name: 'Band' } });

beforeEach(() => {
  vi.clearAllMocks();
  useBigLibraryStore.setState({ key: null, items: [], status: 'idle' });
  apiService.getPlaylists.mockResolvedValue({ data: [{ id: 3, name: 'Road' }] });
  apiService.getFavorites.mockResolvedValue({ data: [] });
  apiService.getNewestAlbums.mockResolvedValue({ data: [album(1)] });
});

const byKey = () => Object.fromEntries(useBigLibraryStore.getState().items.map((i) => [`${i.kind}:${i.id}`, i]));

test('pages through every album and collects artists and playlists once', async () => {
  const full = Array.from({ length: ALBUM_PAGE_SIZE }, (_, i) => album(i + 1));
  apiService.getNewestAlbums
    .mockResolvedValueOnce({ data: full })
    .mockResolvedValueOnce({ data: [album(999)] });

  await useBigLibraryStore.getState().load(7);

  expect(apiService.getNewestAlbums.mock.calls).toEqual([
    [ALBUM_PAGE_SIZE, 0, null],
    [ALBUM_PAGE_SIZE, ALBUM_PAGE_SIZE, null],
  ]);
  const items = useBigLibraryStore.getState().items;
  expect(items).toHaveLength(ALBUM_PAGE_SIZE + 1 + 1 + 1);
  expect(byKey()['artist:1000']).toMatchObject({ name: 'Band' });
  expect(byKey()['album:999']).toMatchObject({ name: 'Album 999', subtitle: 'Band' });
  expect(useBigLibraryStore.getState().status).toBe('ready');
});

test('flags favorites and adds ones the album list does not reach', async () => {
  apiService.getFavorites.mockResolvedValue({ data: [
    { kind: 'artist', item: { id: 1000, name: 'Band' } },
    { kind: 'artist', item: { id: 55, name: 'Singles Only' } },
    { kind: 'track', item: { id: 9, title: 'A song' } },
    { kind: 'album', item: null },
  ] });

  await useBigLibraryStore.getState().load(7);

  expect(byKey()['artist:1000'].favorite).toBe(true);
  expect(byKey()['artist:55']).toMatchObject({ name: 'Singles Only', favorite: true });
  expect(byKey()['track:9']).toBeUndefined();
});

test('under a profile filter, favorites outside it are not added', async () => {
  apiService.getFavorites.mockResolvedValue({ data: [{ kind: 'artist', item: { id: 55, name: 'Outside' } }] });

  await useBigLibraryStore.getState().load(7, 2);

  expect(apiService.getNewestAlbums).toHaveBeenCalledWith(ALBUM_PAGE_SIZE, 0, 2);
  expect(apiService.getPlaylists).toHaveBeenCalledWith(2);
  expect(byKey()['artist:55']).toBeUndefined();
});

test('loads once per user and filter', async () => {
  await useBigLibraryStore.getState().load(7);
  await useBigLibraryStore.getState().load(7);
  expect(apiService.getNewestAlbums).toHaveBeenCalledTimes(1);
  await useBigLibraryStore.getState().load(7, 2);
  expect(apiService.getNewestAlbums).toHaveBeenCalledTimes(2);
});

test('a failed request keeps what loaded, reports an error and can be retried', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  apiService.getNewestAlbums.mockRejectedValueOnce(new Error('offline'));

  await useBigLibraryStore.getState().load(7);

  expect(useBigLibraryStore.getState().status).toBe('error');
  expect(byKey()['playlist:3']).toBeDefined();

  await useBigLibraryStore.getState().load(7);
  expect(useBigLibraryStore.getState().status).toBe('ready');
  expect(byKey()['album:1']).toBeDefined();
});

test('a response that is not a list is an error, not a crash', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  apiService.getPlaylists.mockResolvedValue({ data: { error: 'nope' } });
  await useBigLibraryStore.getState().load(7);
  expect(useBigLibraryStore.getState().status).toBe('error');
});

test('a slow load for an old filter does not overwrite the new one', async () => {
  let release;
  apiService.getNewestAlbums.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  const first = useBigLibraryStore.getState().load(7);
  await vi.waitFor(() => expect(release).toBeDefined());
  await useBigLibraryStore.getState().load(7, 2);
  release({ data: [album(42)] });
  await first;

  expect(useBigLibraryStore.getState().key).toBe('7:2');
  expect(byKey()['album:42']).toBeUndefined();
});

test('reopening search refreshes favorites without reloading the names', async () => {
  await useBigLibraryStore.getState().load(7);
  apiService.getFavorites.mockResolvedValue({ data: [{ kind: 'playlist', item: { id: 3, name: 'Road' } }] });
  await useBigLibraryStore.getState().load(7);
  expect(byKey()['playlist:3'].favorite).toBe(true);
  expect(byKey()['album:1']).toBeDefined();
  expect(apiService.getNewestAlbums).toHaveBeenCalledTimes(1);
});

test('a failed favorites refresh keeps the names', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await useBigLibraryStore.getState().load(7);
  apiService.getFavorites.mockRejectedValue(new Error('offline'));
  await useBigLibraryStore.getState().load(7);
  expect(byKey()['album:1']).toBeDefined();
  expect(useBigLibraryStore.getState().status).toBe('ready');
});

test('a retry that fails again keeps what had loaded before', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const full = Array.from({ length: ALBUM_PAGE_SIZE }, (_, i) => album(i + 1));
  apiService.getNewestAlbums
    .mockResolvedValueOnce({ data: full })
    .mockRejectedValue(new Error('offline'));
  await useBigLibraryStore.getState().load(7);
  await useBigLibraryStore.getState().load(7);
  expect(byKey()['album:1']).toBeDefined();
  expect(useBigLibraryStore.getState().status).toBe('error');
});

test('a retry whose favorites request fails keeps the stars', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  apiService.getFavorites.mockResolvedValueOnce({ data: [{ kind: 'playlist', item: { id: 3, name: 'Road' } }] });
  apiService.getNewestAlbums.mockRejectedValueOnce(new Error('offline'));
  await useBigLibraryStore.getState().load(7);
  apiService.getFavorites.mockRejectedValueOnce(new Error('offline'));
  await useBigLibraryStore.getState().load(7);
  expect(byKey()['playlist:3'].favorite).toBe(true);
});

test('a late favorites refresh does not interrupt a reload of the same filter', async () => {
  await useBigLibraryStore.getState().load(7);
  let release;
  apiService.getFavorites.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  const refresh = useBigLibraryStore.getState().load(7);
  useBigLibraryStore.setState({ status: 'loading', items: [] });
  release({ data: [] });
  await refresh;
  expect(useBigLibraryStore.getState().items).toEqual([]);
});

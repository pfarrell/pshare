import { vi } from 'vitest';
import { StrictMode } from 'react';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import BigButtons from './BigButtons';
import { usePlayerStore } from '../stores/playerStore';
import { useAuthStore } from '../stores/authStore';
import { useProfileFilterStore } from '../stores/profileFilterStore';
import { useBigSearchStore } from '../big/bigSearchStore';
import { useBigLibraryStore } from '../big/bigLibraryStore';
import { apiService } from '../services/api';
import { EXIT_GUARD_MS, RANGES, RECENT_TIMEOUT_MS } from '../big/bigConfig';

vi.mock('../services/api', () => ({
  apiService: {
    getNewestAlbums: vi.fn(),
    getPlaylists: vi.fn(),
    getFavorites: vi.fn(),
    getRecentAlbums: vi.fn(),
    getRecentPlaylists: vi.fn(),
    getRecentCollections: vi.fn(),
    getAlbum: vi.fn(),
    getPlaylist: vi.fn(),
    getRandomScopeTracks: vi.fn(),
    searchKeypad: vi.fn(),
    getImageUrl: vi.fn((path) => `/images/${path}`),
  },
}));

const track = (id) => ({ id, title: `Track ${id}`, url: `/stream/${id}` });
const actions = {};

const renderBig = (entries = ['/', '/big'], index = entries.length - 1) =>
  render(
    <MemoryRouter initialEntries={entries} initialIndex={index}>
      <Routes>
        <Route path="/" element={<div>home page</div>} />
        <Route path="/recent" element={<div>recent page</div>} />
        <Route path="/big" element={<BigButtons />} />
      </Routes>
    </MemoryRouter>
  );

const button = (name) => screen.getByRole('button', { name });
const click = (name) => fireEvent.click(button(name));
const onTiles = () => document.querySelector('.big-tiles') !== null;
// What a user taps to spell `text`, whatever letters each key covers.
const rangeFor = (ch) => RANGES.find((range) => range.chars.includes(ch));
const spell = (text) => [...text].forEach((ch) => click(new RegExp(`^${rangeFor(ch).label}`)));
const tapsShown = (text) => [...text].map((ch) => rangeFor(ch).label).join('  ');
// Exit ignores taps just after a return to the tiles; this taps it after that.
const exitAfterGuard = () => {
  const later = performance.now() + EXIT_GUARD_MS;
  const clock = vi.spyOn(performance, 'now').mockReturnValue(later);
  click('Exit');
  clock.mockRestore();
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useAuthStore.setState({ user: { id: 1, username: 'pat' }, isAuthenticated: true });
  useProfileFilterStore.setState({ activeProfileId: null });
  useBigSearchStore.getState().clear();
  useBigLibraryStore.setState({ key: null, items: [], status: 'idle' });
  Object.assign(actions, {
    addTracks: vi.fn(),
    setQueueSource: vi.fn(),
    togglePlayPause: vi.fn(),
    playNext: vi.fn(),
    playPrev: vi.fn(),
    unlockForGesture: vi.fn(),
  });
  usePlayerStore.setState({ ...actions, currentTrack: null, isPlaying: false, playlist: [] });
  apiService.getNewestAlbums.mockResolvedValue({ data: [
    { id: 10, title: 'Abbey Road', artist: { id: 20, name: 'The Beatles' } },
  ] });
  apiService.getPlaylists.mockResolvedValue({ data: [{ id: 30, name: 'Beach Day' }] });
  apiService.getFavorites.mockResolvedValue({ data: [] });
  apiService.getRecentAlbums.mockResolvedValue({ data: [] });
  apiService.getRecentPlaylists.mockResolvedValue({ data: [] });
  apiService.getRecentCollections.mockResolvedValue({ data: [] });
  apiService.getAlbum.mockResolvedValue({ data: { tracks: [track(3)] } });
  apiService.getPlaylist.mockResolvedValue({ data: { playlist: { id: 30, name: 'Beach Day' }, tracks: [track(4)] } });
  apiService.getRandomScopeTracks.mockResolvedValue({ data: { tracks: [track(5)] } });
  apiService.searchKeypad.mockResolvedValue({ data: { tracks: [] } });
});

const playedWith = (tracks) =>
  waitFor(() => expect(actions.addTracks).toHaveBeenCalledWith(
    tracks, false, { flashActivity: true, playImmediately: true },
  ));

describe('main screen', () => {
  test('shows the six tiles in fixed order', () => {
    const { baseElement } = renderBig();
    const tiles = [...baseElement.querySelectorAll('.big-tile')].map((t) => t.lastChild.textContent);
    expect(tiles).toEqual(['Play', 'Search', 'Back', 'Next', 'Recent', 'Favorites']);
    expect(screen.queryByRole('button', { name: /Surprise/ })).not.toBeInTheDocument();
    expect(screen.getByText('Nothing playing')).toBeInTheDocument();
  });

  test('shows the current track and its art', () => {
    usePlayerStore.setState({
      currentTrack: { title: 'Something', artist: { name: 'The Beatles' }, image_path: 'a.jpg' },
      isPlaying: true,
    });
    const { baseElement } = renderBig();
    expect(screen.getByText('Something')).toBeInTheDocument();
    expect(screen.getByText('The Beatles')).toBeInTheDocument();
    expect(baseElement.querySelector('.big-art')).toHaveAttribute('src', '/images/a.jpg');
    expect(button(/Pause$/)).toBeInTheDocument();
  });

  test('a track with no artist does not crash the screen', () => {
    usePlayerStore.setState({ currentTrack: { title: 'Orphan', artist: null } });
    renderBig();
    expect(screen.getByText('Orphan')).toBeInTheDocument();
  });

  test('Play, Back and Next are disabled until there are tracks to play', () => {
    renderBig();
    expect(button(/Play$/)).toBeDisabled();
    expect(button(/Next$/)).toBeDisabled();
    expect(button(/Back$/)).toBeDisabled();
    expect(button(/Search$/)).toBeEnabled();
    act(() => usePlayerStore.setState({ playlist: [track(1)] }));
    expect(button(/Play$/)).toBeEnabled();
    expect(button(/Next$/)).toBeEnabled();
    expect(button(/Back$/)).toBeEnabled();
  });

  test('Play/Pause and Next drive the player', () => {
    usePlayerStore.setState({ playlist: [track(1), track(2)] });
    renderBig();
    click(/Play$/);
    click(/Next$/);
    expect(actions.togglePlayPause).toHaveBeenCalledTimes(1);
    expect(actions.playNext).toHaveBeenCalledWith({ manual: true });
  });

  test('Back goes to the previous track', () => {
    usePlayerStore.setState({ playlist: [track(1), track(2)] });
    renderBig();
    click(/Back$/);
    expect(actions.playPrev).toHaveBeenCalledTimes(1);
    expect(actions.playNext).not.toHaveBeenCalled();
  });

  test('Exit goes back to where the user was', () => {
    renderBig(['/recent', '/big']);
    click('Exit');
    expect(screen.getByText('recent page')).toBeInTheDocument();
  });

  test('Exit goes home when Big Buttons was the first page loaded', () => {
    renderBig([{ pathname: '/big', key: 'default' }]);
    click('Exit');
    expect(screen.getByText('home page')).toBeInTheDocument();
  });
});

describe('the overlay', () => {
  test('is portaled to <body>, over the header and footer', () => {
    const { container, baseElement } = renderBig();
    expect(container.querySelector('.big-mode')).toBeNull();
    expect(baseElement.querySelector(':scope > .big-mode')).not.toBeNull();
  });

  test('keeps the screen awake while open', async () => {
    const release = vi.fn(() => Promise.resolve());
    const request = vi.fn(() => Promise.resolve({ release }));
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
    renderBig(['/recent', '/big']);
    await waitFor(() => expect(request).toHaveBeenCalledWith('screen'));
    click('Exit');
    expect(release).toHaveBeenCalled();
    delete navigator.wakeLock;
  });

  const screens = [[/Search$/], [/Favorites$/], [/Recent$/]];
  const barButtons = (root) => [...root.querySelectorAll('.big-bar button')].map((b) => b.textContent);

  test.each(screens)('after %s, Back is last in the top bar and the only way out', async (tile) => {
    const { baseElement } = renderBig();
    click(tile);
    await act(async () => {});
    expect(baseElement.querySelector('.big-bar').lastChild).toBe(button('Back'));
    expect(screen.queryByRole('button', { name: 'Exit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
    click('Back');
    expect(onTiles()).toBe(true);
  });

  test.each(screens)('after %s and Back, Exit goes back to where the user was', async (tile) => {
    renderBig(['/recent', '/big']);
    click(tile);
    await act(async () => {});
    click('Back');
    exitAfterGuard();
    expect(screen.getByText('recent page')).toBeInTheDocument();
  });

  test.each(screens)('after %s and Back, Exit goes home when Big Buttons was loaded first', async (tile) => {
    renderBig([{ pathname: '/big', key: 'default' }]);
    click(tile);
    await act(async () => {});
    click('Back');
    exitAfterGuard();
    expect(screen.getByText('home page')).toBeInTheDocument();
  });

  // Abbey Road is served by both lists.
  const pickWhileLoading = async (tile) => {
    let release;
    apiService.getAlbum.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    apiService.getFavorites.mockResolvedValue({ data: [
      { kind: 'album', item: { id: 10, title: 'Abbey Road' } },
    ] });
    renderBig(['/recent', '/big']);
    click(tile);
    fireEvent.click(await screen.findByText('Abbey Road'));
    click('Back');
    return () => act(async () => release({ data: { tracks: [track(3)] } }));
  };

  test.each([[/Favorites$/], [/Recent$/]])('Back from %s while a row loads still plays it', async (tile) => {
    const finishLoading = await pickWhileLoading(tile);
    await finishLoading();
    expect(actions.addTracks).toHaveBeenCalled();
  });

  test.each([[/Favorites$/], [/Recent$/]])('Back from %s then Exit cancels a loading row', async (tile) => {
    const finishLoading = await pickWhileLoading(tile);
    exitAfterGuard();
    await finishLoading();
    expect(actions.addTracks).not.toHaveBeenCalled();
  });

  test('Search’s top bar is the status, then Back', async () => {
    const { baseElement } = renderBig();
    click(/Search$/);
    await act(async () => {});
    expect(barButtons(baseElement)).toEqual(['Back']);
    const bar = baseElement.querySelector('.big-bar');
    expect([...bar.children].map((child) => child.className)).toEqual(['big-status', 'big-bar-button']);
  });

  test('after a failed load, Retry sits between the status and Back', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    apiService.getNewestAlbums.mockRejectedValueOnce(new Error('offline'));
    const { baseElement } = renderBig();
    click(/Search$/);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(barButtons(baseElement)).toEqual(['Retry', 'Back']);
    expect(retry.previousSibling).toHaveClass('big-status');
    expect(baseElement.querySelector('.big-bar').lastChild).toBe(button('Back'));
  });

  const keys = (root) => [...root.querySelectorAll('.big-key')].map((k) => k.textContent);

  test('Search has four keys, with the digits on the first', async () => {
    const { baseElement } = renderBig();
    click(/Search$/);
    await act(async () => {});
    expect(keys(baseElement)).toEqual(['A–F0–9', 'G–L', 'M–R', 'S–Z']);
  });

  test('a phone that saved the 6-key layout opens on the configured keys', async () => {
    const error = vi.spyOn(console, 'error');
    localStorage.setItem('big-search', '{"layout":6}');
    // A fresh page load: anything read from storage at import is read again.
    vi.resetModules();
    const { default: ReloadedBigButtons } = await import('./BigButtons');
    const { baseElement } = render(
      <MemoryRouter initialEntries={['/big']}><ReloadedBigButtons /></MemoryRouter>
    );
    click(/Search$/);
    await act(async () => {});
    expect(keys(baseElement)).toEqual(RANGES.map((r) => `${r.label}${r.extra ?? ''}`));
    expect(keys(baseElement)).toHaveLength(4);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  test('Search’s bottom row is just Undo and Clear', async () => {
    const { baseElement } = renderBig();
    click(/Search$/);
    await act(async () => {});
    expect([...baseElement.querySelectorAll('.big-actions button')].map((b) => b.textContent))
      .toEqual(['⌫ Undo', 'Clear']);
  });
});

describe('the Exit guard', () => {
  let now;
  beforeEach(() => {
    now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('Exit works at once when Big Buttons is first opened', () => {
    renderBig(['/recent', '/big']);
    click('Exit');
    expect(screen.getByText('recent page')).toBeInTheDocument();
  });

  test.each([[/Search$/], [/Favorites$/], [/Recent$/]])(
    'after returning from %s, Exit ignores taps for the guard time',
    async (tile) => {
      renderBig(['/recent', '/big']);
      click(tile);
      await act(async () => {});
      now = 1000;
      click('Back');
      click('Exit');
      now = 1000 + EXIT_GUARD_MS - 1;
      click('Exit');
      expect(onTiles()).toBe(true);
      expect(button('Exit')).toBeEnabled();
      now = 1000 + EXIT_GUARD_MS;
      click('Exit');
      expect(screen.getByText('recent page')).toBeInTheDocument();
    },
  );

  test('the guard also follows the return after a row starts playing', async () => {
    renderBig(['/recent', '/big']);
    click(/Recent$/);
    fireEvent.click(await screen.findByText('Abbey Road'));
    await waitFor(() => expect(onTiles()).toBe(true));
    click('Exit');
    expect(onTiles()).toBe(true);
    now = EXIT_GUARD_MS;
    click('Exit');
    expect(screen.getByText('recent page')).toBeInTheDocument();
  });

  test('an ignored Exit tap does not cancel a loading row', async () => {
    let release;
    apiService.getAlbum.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    renderBig(['/recent', '/big']);
    click(/Recent$/);
    fireEvent.click(await screen.findByText('Abbey Road'));
    click('Back');
    click('Exit');
    await act(async () => release({ data: { tracks: [track(3)] } }));
    expect(actions.addTracks).toHaveBeenCalled();
  });
});

describe('favorites', () => {
  // One of each kind, plus one whose item is gone.
  const favorites = [
    { kind: 'collection', item: { id: 40, name: 'Summer' } },
    { kind: 'track', item: { ...track(6), artist: { name: 'Björk' } } },
    { kind: 'artist', item: { id: 20, name: 'The Beatles' } },
    { kind: 'album', item: null },
    { kind: 'album', item: { id: 10, title: 'Abbey Road', artist: { id: 20, name: 'The Beatles' } } },
    { kind: 'playlist', item: { id: 30, name: 'Beach Day' } },
  ];
  const served = ['Summer', 'Track 6', 'The Beatles', 'Abbey Road', 'Beach Day'];
  const titles = (root) => [...root.querySelectorAll('.big-row-title')].map((n) => n.textContent);
  const openFavorites = async () => {
    click(/Favorites$/);
    await screen.findByText('Summer');
  };

  beforeEach(() => {
    apiService.getFavorites.mockResolvedValue({ data: favorites });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('every favorite appears once, in a new random order on each opening', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.999999);
    const { baseElement } = renderBig();
    await openFavorites();
    const first = titles(baseElement);
    expect([...first].sort()).toEqual([...served].sort());

    click('Back');
    random.mockReturnValue(0);
    await openFavorites();
    const second = titles(baseElement);
    expect([...second].sort()).toEqual([...served].sort());
    expect(second).not.toEqual(first);
  });

  test('rows stay put while the list is open, even after a failed play', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let failPlay;
    apiService.getAlbum.mockImplementation(() => new Promise((_, reject) => { failPlay = reject; }));
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    const { baseElement } = renderBig();
    await openFavorites();
    const before = titles(baseElement);
    random.mockReturnValue(0.5);
    fireEvent.click(screen.getByText('Abbey Road'));
    act(() => usePlayerStore.setState({ playlist: [track(1)], isPlaying: true }));
    expect(titles(baseElement)).toEqual(before);
    await act(async () => failPlay(new Error('offline')));
    expect(screen.getByText('Couldn’t play that')).toBeInTheDocument();
    expect(titles(baseElement)).toEqual(before);
    expect(apiService.getFavorites).toHaveBeenCalledTimes(1);
  });

  // StrictMode (as main.jsx renders the app in dev) loads the list twice.
  const openTwice = () => {
    const loads = [];
    apiService.getFavorites.mockImplementation(
      () => new Promise((resolve, reject) => { loads.push({ resolve, reject }); }),
    );
    const view = render(
      <StrictMode>
        <MemoryRouter initialEntries={['/big']}><BigButtons /></MemoryRouter>
      </StrictMode>
    );
    click(/Favorites$/);
    expect(loads).toHaveLength(2);
    return { ...view, loads };
  };

  test('only the latest load fills the list, so rows never reshuffle', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    const { baseElement, loads } = openTwice();
    await act(async () => loads[1].resolve({ data: favorites }));
    const before = titles(baseElement);
    random.mockReturnValue(0.999999);
    await act(async () => loads[0].resolve({ data: favorites }));
    expect(titles(baseElement)).toEqual(before);
  });

  test('an earlier load failing late does not replace the list with a retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { baseElement, loads } = openTwice();
    await act(async () => loads[1].resolve({ data: favorites }));
    const before = titles(baseElement);
    await act(async () => loads[0].reject(new Error('offline')));
    expect(screen.queryByText(/Tap to retry/)).not.toBeInTheDocument();
    expect(titles(baseElement)).toEqual(before);
  });

  test.each([
    ['Summer', 'Collection', () => apiService.getRandomScopeTracks, ['collection', 40], 5, { type: 'collection', id: 40 }],
    ['The Beatles', 'Artist', () => apiService.getRandomScopeTracks, ['artist', 20], 5, { type: 'artist', id: 20 }],
    ['Abbey Road', 'Album · The Beatles', () => apiService.getAlbum, [10, { summary: false }], 3, { type: 'album', id: 10 }],
    ['Beach Day', 'Playlist', () => apiService.getPlaylist, [30], 4, { type: 'playlist', id: 30 }],
  ])('%s is labelled %s and plays', async (name, label, fetcher, args, trackId, source) => {
    renderBig();
    await openFavorites();
    expect(screen.getByText(name).closest('.big-row').querySelector('.big-row-subtitle')).toHaveTextContent(label);
    fireEvent.click(screen.getByText(name));
    await playedWith([expect.objectContaining({ id: trackId })]);
    expect(fetcher()).toHaveBeenCalledWith(...args);
    expect(actions.setQueueSource).toHaveBeenCalledWith(source);
    await waitFor(() => expect(onTiles()).toBe(true));
  });

  test('a track is labelled with its artist and plays', async () => {
    renderBig();
    await openFavorites();
    expect(screen.getByText('Track 6').closest('.big-row')).toHaveTextContent('Track · Björk');
    fireEvent.click(screen.getByText('Track 6'));
    await playedWith([expect.objectContaining({ id: 6 })]);
  });

  test('a failed list offers a retry, and Back returns to the tiles', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    apiService.getFavorites.mockResolvedValue({ data: [] });
    apiService.getFavorites.mockRejectedValueOnce(new Error('offline'));
    renderBig();
    click(/Favorites$/);
    fireEvent.click(await screen.findByText(/Tap to retry/));
    expect(await screen.findByText('Nothing here yet.')).toBeInTheDocument();
    click('Back');
    expect(onTiles()).toBe(true);
  });
});

describe('recent', () => {
  const lists = () => [
    apiService.getNewestAlbums, apiService.getRecentAlbums,
    apiService.getRecentPlaylists, apiService.getRecentCollections,
  ];
  const rowsOf = (root) => [...root.querySelectorAll('.big-scroll .big-row')].map((row) => [
    row.querySelector('.big-row-title').textContent,
    row.querySelector('.big-row-subtitle')?.textContent,
  ]);
  const titles = (root) => rowsOf(root).map(([title]) => title);
  const openRecent = async () => {
    const view = renderBig();
    click(/Recent$/);
    await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument());
    return view;
  };

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    apiService.getRecentAlbums.mockResolvedValue({ data: [
      { id: 11, title: 'Kind of Blue', artist: { id: 21, name: 'Miles Davis' } },
    ] });
    apiService.getRecentPlaylists.mockResolvedValue({ data: [{ id: 30, name: 'Beach Day' }] });
    apiService.getRecentCollections.mockResolvedValue({ data: [{ id: 40, name: 'Summer' }] });
  });

  test('mixes added and played, each row labelled with its kind', async () => {
    const { baseElement } = await openRecent();
    expect(rowsOf(baseElement).sort()).toEqual([
      ['Abbey Road', 'Album · The Beatles'],
      ['Beach Day', 'Playlist'],
      ['Kind of Blue', 'Album · Miles Davis'],
      ['Miles Davis', 'Artist'],
      ['Summer', 'Collection'],
      ['The Beatles', 'Artist'],
    ]);
    expect(apiService.getNewestAlbums).toHaveBeenCalledWith(30, 0, null);
    expect(apiService.getRecentAlbums).toHaveBeenCalledWith(30, null);
    expect(apiService.getRecentPlaylists).toHaveBeenCalledWith(30);
    expect(apiService.getRecentCollections).toHaveBeenCalledWith(30);
  });

  test.each([
    ['The Beatles', () => apiService.getRandomScopeTracks, ['artist', 20], 5, { type: 'artist', id: 20 }],
    ['Summer', () => apiService.getRandomScopeTracks, ['collection', 40], 5, { type: 'collection', id: 40 }],
    ['Abbey Road', () => apiService.getAlbum, [10, { summary: false }], 3, { type: 'album', id: 10 }],
    ['Beach Day', () => apiService.getPlaylist, [30], 4, { type: 'playlist', id: 30 }],
  ])('tapping %s plays it and returns to the tiles', async (name, fetcher, args, trackId, source) => {
    await openRecent();
    fireEvent.click(screen.getByText(name));
    expect(actions.unlockForGesture).toHaveBeenCalled();
    await waitFor(() => expect(onTiles()).toBe(true));
    expect(fetcher()).toHaveBeenCalledWith(...args);
    expect(actions.addTracks).toHaveBeenCalledWith(
      [expect.objectContaining({ id: trackId })], false, { flashActivity: true, playImmediately: true },
    );
    expect(actions.setQueueSource).toHaveBeenCalledWith(source);
  });

  test('rows stay put while the list is open', async () => {
    let releaseAlbum;
    apiService.getAlbum.mockImplementation(() => new Promise((resolve) => { releaseAlbum = resolve; }));
    const { baseElement } = await openRecent();
    const before = titles(baseElement);
    fireEvent.click(screen.getByText('Abbey Road'));
    act(() => usePlayerStore.setState({ playlist: [track(1)], isPlaying: true }));
    expect(titles(baseElement)).toEqual(before);
    await act(async () => releaseAlbum({ data: { tracks: [] } }));
    expect(screen.getByText('Nothing to play there')).toBeInTheDocument();
    expect(titles(baseElement)).toEqual(before);
    lists().forEach((list) => expect(list).toHaveBeenCalledTimes(1));
  });

  test('a stalled request does not hold back the list', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    apiService.getRecentCollections.mockImplementation(() => new Promise(() => {}));
    const { baseElement } = renderBig();
    click(/Recent$/);
    await act(async () => vi.advanceTimersByTimeAsync(RECENT_TIMEOUT_MS - 1));
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(titles(baseElement).sort())
      .toEqual(['Abbey Road', 'Beach Day', 'Kind of Blue', 'Miles Davis', 'The Beatles']);
  });

  test('each opening draws a new mix', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    const { baseElement } = await openRecent();
    const first = titles(baseElement);
    click('Back');
    random.mockReturnValue(0.999);
    click(/Recent$/);
    await screen.findByText('Summer');
    expect(titles(baseElement)).not.toEqual(first);
    expect([...titles(baseElement)].sort()).toEqual([...first].sort());
    lists().forEach((list) => expect(list).toHaveBeenCalledTimes(2));
  });

  test('with a profile filter, albums and artists follow it and the rest are left out', async () => {
    useProfileFilterStore.setState({ activeProfileId: 2 });
    const { baseElement } = await openRecent();
    expect(apiService.getNewestAlbums).toHaveBeenCalledWith(30, 0, 2);
    expect(apiService.getRecentAlbums).toHaveBeenCalledWith(30, 2);
    expect(apiService.getRecentPlaylists).not.toHaveBeenCalled();
    expect(apiService.getRecentCollections).not.toHaveBeenCalled();
    expect(titles(baseElement).sort()).toEqual(['Abbey Road', 'Kind of Blue', 'Miles Davis', 'The Beatles']);
  });

  test.each([
    ['fails', () => Promise.reject(new Error('offline'))],
    ['answers with something else', () => Promise.resolve({ data: '<html>' })],
  ])('when one request %s, lists what did load', async (_, bad) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    apiService.getRecentAlbums.mockImplementation(bad);
    const { baseElement } = await openRecent();
    expect(titles(baseElement).sort()).toEqual(['Abbey Road', 'Beach Day', 'Summer', 'The Beatles']);
    expect(screen.queryByText(/Tap to retry/)).not.toBeInTheDocument();
  });

  test('when every request fails, offers a retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    lists().forEach((list) => list.mockRejectedValueOnce(new Error('offline')));
    await openRecent();
    fireEvent.click(screen.getByText(/Tap to retry/));
    expect(await screen.findByText('Summer')).toBeInTheDocument();
    expect(screen.queryByText(/Tap to retry/)).not.toBeInTheDocument();
  });

  test('when nothing loaded and one request failed, offers a retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    lists().forEach((list) => list.mockResolvedValue({ data: [] }));
    apiService.getRecentPlaylists.mockRejectedValue(new Error('offline'));
    await openRecent();
    expect(screen.getByText(/Tap to retry/)).toBeInTheDocument();
  });

  test('says so when there is nothing recent', async () => {
    lists().forEach((list) => list.mockResolvedValue({ data: [] }));
    await openRecent();
    expect(screen.getByText('Nothing here yet.')).toBeInTheDocument();
  });

  test('a slow first load cannot reshuffle the list after a newer one', async () => {
    let releaseFirst;
    apiService.getRecentCollections
      .mockImplementationOnce(() => new Promise((resolve) => { releaseFirst = resolve; }));
    renderBig();
    click(/Recent$/);
    act(() => useProfileFilterStore.setState({ activeProfileId: 2 }));
    await screen.findByText('Abbey Road');
    await act(async () => releaseFirst({ data: [{ id: 40, name: 'Summer' }] }));
    expect(screen.queryByText('Summer')).not.toBeInTheDocument();
  });
});

describe('range search', () => {
  const openSearch = async () => {
    const view = renderBig();
    click(/Search$/);
    await waitFor(() => expect(useBigLibraryStore.getState().status).toBe('ready'));
    return view;
  };
  const titles = (root) => [...root.querySelectorAll('.big-row-title')].map((n) => n.textContent);

  test('re-ranks on every tap; Undo and Clear step back', async () => {
    const { baseElement } = await openSearch();
    spell('b');
    expect(titles(baseElement)).toEqual(['Abbey Road', 'Beach Day']);
    spell('eat');
    expect(titles(baseElement)).toEqual(['The Beatles']);
    click('⌫ Undo');
    // Back to three taps: “bea” is also how “Abbey” is tapped.
    expect(titles(baseElement)).toEqual(['Abbey Road', 'Beach Day']);
    click('Clear');
    expect(titles(baseElement)).toEqual([]);
    expect(screen.getByText('Tap each letter’s range')).toBeInTheDocument();
  });

  test('always has the same number of rows, filled or not', async () => {
    const { baseElement } = await openSearch();
    expect(baseElement.querySelectorAll('.big-rows > *')).toHaveLength(4);
    spell('b');
    expect(baseElement.querySelectorAll('.big-rows > *')).toHaveLength(4);
  });

  const expectEmptySearch = (root) => {
    expect(screen.getByTestId('big-taps').textContent).toBe('Tap each letter’s range');
    expect(titles(root)).toEqual([]);
  };
  test('Search opens empty after Back', async () => {
    const { baseElement } = await openSearch();
    spell('b');
    click('Back');
    click(/Search$/);
    expectEmptySearch(baseElement);
  });

  test('Search opens empty after playing a result', async () => {
    const { baseElement } = await openSearch();
    spell('b');
    fireEvent.click(screen.getByText('Abbey Road'));
    await waitFor(() => expect(onTiles()).toBe(true));
    click(/Search$/);
    expectEmptySearch(baseElement);
  });

  test('Search opens empty after leaving Big Buttons and returning', async () => {
    const first = await openSearch();
    spell('b');
    click('Back');
    exitAfterGuard();
    first.unmount();

    const { baseElement } = renderBig();
    click(/Search$/);
    expectEmptySearch(baseElement);
  });

  test.each([
    ['The Beatles', () => apiService.getRandomScopeTracks, ['artist', 20], 5, { type: 'artist', id: 20 }],
    ['Abbey Road', () => apiService.getAlbum, [10, { summary: false }], 3, { type: 'album', id: 10 }],
    ['Beach Day', () => apiService.getPlaylist, [30], 4, { type: 'playlist', id: 30 }],
  ])('tapping %s plays it now and returns to the tiles', async (name, fetcher, args, trackId, source) => {
    await openSearch();
    spell('b');
    // Only two name rows: The Beatles needs "bea" plus t to reach one.
    if (name === 'The Beatles') spell('eat');
    fireEvent.click(screen.getByText(name));
    expect(actions.unlockForGesture).toHaveBeenCalled();
    await waitFor(() => expect(onTiles()).toBe(true));
    expect(fetcher()).toHaveBeenCalledWith(...args);
    expect(actions.addTracks).toHaveBeenCalledWith(
      [expect.objectContaining({ id: trackId })], false, { flashActivity: true, playImmediately: true },
    );
    expect(actions.setQueueSource).toHaveBeenCalledWith(source);
  });

  test('a failed play stays on the search and says so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    apiService.getAlbum.mockRejectedValue(new Error('offline'));
    await openSearch();
    spell('a');
    fireEvent.click(screen.getByText('Abbey Road'));
    expect(await screen.findByText('Couldn’t play that')).toBeInTheDocument();
    expect(screen.getByText('Abbey Road')).toBeInTheDocument();
    expect(screen.getByTestId('big-taps').textContent).toBe(tapsShown('a'));
    // The message goes away as soon as the search changes.
    spell('b');
    expect(screen.queryByText('Couldn’t play that')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Abbey Road'));
    await screen.findByText('Couldn’t play that');
    click('⌫ Undo');
    expect(screen.queryByText('Couldn’t play that')).not.toBeInTheDocument();
  });

  test('only the latest tapped row plays', async () => {
    let releaseAlbum;
    apiService.getAlbum.mockImplementation(() => new Promise((resolve) => { releaseAlbum = resolve; }));
    await openSearch();
    spell('a');
    fireEvent.click(screen.getByText('Abbey Road'));
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Beach Day'));
    await waitFor(() => expect(actions.addTracks).toHaveBeenCalledTimes(1));
    await act(async () => releaseAlbum({ data: { tracks: [track(3)] } }));
    expect(actions.addTracks).toHaveBeenCalledTimes(1);
  });

  test('Back then Exit while a row is loading cancels the play', async () => {
    let releaseAlbum;
    apiService.getAlbum.mockImplementation(() => new Promise((resolve) => { releaseAlbum = resolve; }));
    await openSearch();
    spell('a');
    fireEvent.click(screen.getByText('Abbey Road'));
    click('Back');
    exitAfterGuard();
    await act(async () => releaseAlbum({ data: { tracks: [track(3)] } }));
    expect(actions.addTracks).not.toHaveBeenCalled();
  });

  test('Back from search while a row loads still plays it', async () => {
    let releaseAlbum;
    apiService.getAlbum.mockImplementation(() => new Promise((resolve) => { releaseAlbum = resolve; }));
    await openSearch();
    spell('a');
    fireEvent.click(screen.getByText('Abbey Road'));
    click('Back');
    click(/Favorites$/);
    await act(async () => releaseAlbum({ data: { tracks: [track(3)] } }));
    expect(actions.addTracks).toHaveBeenCalled();
    expect(within(document.body).getByRole('button', { name: 'Back' })).toBeInTheDocument();
  });

  test('a failed name load offers Retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    apiService.getNewestAlbums.mockRejectedValueOnce(new Error('offline'));
    renderBig();
    click(/Search$/);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.getByText('Couldn’t load all names')).toBeInTheDocument();
    fireEvent.click(retry);
    await waitFor(() => expect(useBigLibraryStore.getState().status).toBe('ready'));
  });
});

describe('song search', () => {
  const song = (id, title, artist = 'Chumbawamba') =>
    ({ ...track(id), title, artist: artist === null ? null : { id: 90, name: artist } });
  const openSearch = async () => {
    const view = renderBig();
    click(/Search$/);
    await waitFor(() => expect(useBigLibraryStore.getState().status).toBe('ready'));
    return view;
  };
  const rows = (root) => [...root.querySelectorAll('.big-rows > *')]
    .map((row) => row.querySelector('.big-row-title')?.textContent ?? '');
  const note = (root) => root.querySelector('.big-note').textContent;
  const deferred = () => {
    const answers = [];
    apiService.searchKeypad.mockImplementation(
      () => new Promise((resolve, reject) => answers.push({ resolve, reject })),
    );
    return answers;
  };
  const answer = (pending, ...tracks) => act(async () => pending.resolve({ data: { tracks } }));

  test('songs are searched from the second tap, with the characters each tap covers', async () => {
    useProfileFilterStore.setState({ activeProfileId: 2 });
    await openSearch();
    const chars = (text) => [...text].map((ch) => rangeFor(ch).chars);
    spell('t');
    expect(apiService.searchKeypad).not.toHaveBeenCalled();
    spell('t');
    expect(apiService.searchKeypad).toHaveBeenCalledWith(chars('tt'), 2);
    spell('am');
    expect(apiService.searchKeypad).toHaveBeenLastCalledWith(chars('ttam'), 2);
    await act(async () => {});
  });

  test('never sends more taps than the server accepts', async () => {
    await openSearch();
    // After opening, since tapping Search clears the taps.
    act(() => useBigSearchStore.setState({ taps: Array(70).fill(0) }));
    await waitFor(() => expect(apiService.searchKeypad).toHaveBeenCalled());
    expect(apiService.searchKeypad.mock.calls.at(-1)[0]).toHaveLength(64);
    await act(async () => {});
  });

  test('two name rows and two song rows that never mix', async () => {
    apiService.searchKeypad.mockResolvedValue({ data: { tracks: [
      song(7, 'Beautiful Day'), song(8, 'Bad'), song(9, 'Bed'),
    ] } });
    const { baseElement } = await openSearch();
    spell('b');
    expect(rows(baseElement)).toEqual(['Abbey Road', 'Beach Day', '', '']);
    spell('e'); // be: Beach Day, The Beatles (and Abbey)
    await screen.findByText('Bad');
    expect(rows(baseElement)).toEqual(['Abbey Road', 'Beach Day', 'Beautiful Day', 'Bad']);
    // No names match, and songs still keep to their own rows.
    spell('t');
    spell('t');
    await screen.findByText('Bad');
    expect(rows(baseElement)).toEqual(['', '', 'Beautiful Day', 'Bad']);
  });

  test('a song row shows its title, "Song" and its artist', async () => {
    apiService.searchKeypad.mockResolvedValue({ data: { tracks: [
      song(7, 'Tubthumping'), song(8, 'Orphan', null),
    ] } });
    const { baseElement } = await openSearch();
    spell('t');
    spell('t');
    await screen.findByText('Tubthumping');
    expect([...baseElement.querySelectorAll('.big-row-subtitle')].map((n) => n.textContent))
      .toEqual(['Song · Chumbawamba', 'Song']);
  });

  test('song rows go blank on each change, and late answers are ignored', async () => {
    const answers = deferred();
    const { baseElement } = await openSearch();
    spell('t');
    spell('t');
    await answer(answers[0], song(7, 'First'));
    expect(screen.getByText('First')).toBeInTheDocument();

    spell('a');
    expect(screen.queryByText('First')).not.toBeInTheDocument();
    click('⌫ Undo');
    // Same taps as the first answer, but its own search: still blank.
    expect(screen.queryByText('First')).not.toBeInTheDocument();
    await answer(answers[1], song(8, 'Late'));
    expect(screen.queryByText('Late')).not.toBeInTheDocument();
    await answer(answers[2], song(9, 'Current'));
    expect(rows(baseElement)).toEqual(['', '', 'Current', '']);

    act(() => useProfileFilterStore.setState({ activeProfileId: 2 }));
    expect(screen.queryByText('Current')).not.toBeInTheDocument();
  });

  test('"No matches" waits for both searches and there is no count', async () => {
    const answers = deferred();
    const { baseElement } = await openSearch();
    spell('t');
    // One tap: songs have not been searched, so nothing can be ruled out.
    expect(note(baseElement)).toBe('');
    spell('t');
    expect(note(baseElement)).toBe('');
    await answer(answers[0]);
    expect(note(baseElement)).toBe('No matches');

    click('Clear');
    spell('a');
    expect(note(baseElement)).toBe('');
  });

  test('"No matches" also waits for the names', async () => {
    let releaseAlbums;
    apiService.getNewestAlbums.mockImplementation(() => new Promise((resolve) => { releaseAlbums = resolve; }));
    const { baseElement } = renderBig();
    click(/Search$/);
    spell('t');
    spell('t');
    await act(async () => {});
    expect(note(baseElement)).toBe('Loading names…');
    await act(async () => releaseAlbums({ data: [] }));
    expect(note(baseElement)).toBe('No matches');
  });

  test('a song found when no name matches is not "No matches"', async () => {
    apiService.searchKeypad.mockResolvedValue({ data: { tracks: [song(7, 'Tubthumping')] } });
    const { baseElement } = await openSearch();
    spell('t');
    spell('t');
    await screen.findByText('Tubthumping');
    expect(note(baseElement)).toBe('');
  });

  test.each([
    ['fails', () => Promise.reject(new Error('offline'))],
    ['answers with something else', () => Promise.resolve({ data: '<html>' })],
  ])('when the song search %s, names still work and the next tap tries again', async (_, bad) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    apiService.searchKeypad.mockImplementationOnce(bad);
    apiService.searchKeypad.mockResolvedValue({ data: { tracks: [song(7, 'Bee')] } });
    const { baseElement } = await openSearch();
    spell('a');
    spell('a');
    expect(await screen.findByText('Couldn’t search songs')).toBeInTheDocument();
    expect(rows(baseElement)).toEqual(['Abbey Road', 'Beach Day', '', '']);
    spell('a');
    expect(screen.queryByText('Couldn’t search songs')).not.toBeInTheDocument();
    expect(await screen.findByText('Bee')).toBeInTheDocument();
  });

  test('a failed song search never says "No matches"', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    apiService.searchKeypad.mockRejectedValue(new Error('offline'));
    const { baseElement } = await openSearch();
    spell('t');
    spell('t');
    await screen.findByText('Couldn’t search songs');
    expect(note(baseElement)).toBe('Couldn’t search songs');
  });

  test('says both when names and songs both fail', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    apiService.getNewestAlbums.mockRejectedValue(new Error('offline'));
    apiService.searchKeypad.mockRejectedValue(new Error('offline'));
    renderBig();
    click(/Search$/);
    spell('t');
    spell('t');
    expect(await screen.findByText('Couldn’t load names or songs')).toBeInTheDocument();
    expect(button('Retry')).toBeInTheDocument();
  });

  test('tapping a song plays it now and returns to the tiles', async () => {
    const found = song(7, 'Tubthumping');
    apiService.searchKeypad.mockResolvedValue({ data: { tracks: [found] } });
    await openSearch();
    spell('t');
    spell('t');
    fireEvent.click(await screen.findByText('Tubthumping'));
    expect(actions.unlockForGesture).toHaveBeenCalled();
    await playedWith([found]);
    expect(actions.setQueueSource).not.toHaveBeenCalled();
    await waitFor(() => expect(onTiles()).toBe(true));
  });
});

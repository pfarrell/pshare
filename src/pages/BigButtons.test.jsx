import { vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import BigButtons from './BigButtons';
import { usePlayerStore } from '../stores/playerStore';
import { useAuthStore } from '../stores/authStore';
import { useProfileFilterStore } from '../stores/profileFilterStore';
import { useBigSearchStore } from '../big/bigSearchStore';
import { useBigLibraryStore } from '../big/bigLibraryStore';
import { apiService } from '../services/api';

vi.mock('../services/api', () => ({
  apiService: {
    getNewestAlbums: vi.fn(),
    getPlaylists: vi.fn(),
    getFavorites: vi.fn(),
    getSurprise: vi.fn(),
    getAlbum: vi.fn(),
    getPlaylist: vi.fn(),
    getRandomScopeTracks: vi.fn(),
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
const onTiles = () => screen.queryByRole('button', { name: /Surprise$/ }) !== null;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useAuthStore.setState({ user: { id: 1, username: 'pat' }, isAuthenticated: true });
  useProfileFilterStore.setState({ activeProfileId: null });
  useBigSearchStore.setState({ layout: 4 });
  useBigSearchStore.getState().reset();
  useBigLibraryStore.setState({ key: null, items: [], status: 'idle' });
  Object.assign(actions, {
    addTracks: vi.fn(),
    setQueueSource: vi.fn(),
    togglePlayPause: vi.fn(),
    playNext: vi.fn(),
    unlockForGesture: vi.fn(),
  });
  usePlayerStore.setState({ ...actions, currentTrack: null, isPlaying: false, playlist: [] });
  apiService.getNewestAlbums.mockResolvedValue({ data: [
    { id: 10, title: 'Abbey Road', artist: { id: 20, name: 'The Beatles' } },
  ] });
  apiService.getPlaylists.mockResolvedValue({ data: [{ id: 30, name: 'Beach Day' }] });
  apiService.getFavorites.mockResolvedValue({ data: [] });
  apiService.getSurprise.mockResolvedValue({ data: { tracks: [track(1), track(2)] } });
  apiService.getAlbum.mockResolvedValue({ data: { tracks: [track(3)] } });
  apiService.getPlaylist.mockResolvedValue({ data: { playlist: { id: 30, name: 'Beach Day' }, tracks: [track(4)] } });
  apiService.getRandomScopeTracks.mockResolvedValue({ data: { tracks: [track(5)] } });
});

const playedWith = (tracks) =>
  waitFor(() => expect(actions.addTracks).toHaveBeenCalledWith(
    tracks, false, { flashActivity: true, playImmediately: true },
  ));

describe('main screen', () => {
  test('shows the six tiles in fixed order', () => {
    const { baseElement } = renderBig();
    const tiles = [...baseElement.querySelectorAll('.big-tile')].map((t) => t.lastChild.textContent);
    expect(tiles).toEqual(['Play', 'Next', 'Search', 'Favorites', 'Recent', 'Surprise']);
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

  test('Play and Next are disabled until there are tracks to play', () => {
    renderBig();
    expect(button(/Play$/)).toBeDisabled();
    expect(button(/Next$/)).toBeDisabled();
    expect(button(/Search$/)).toBeEnabled();
    act(() => usePlayerStore.setState({ playlist: [track(1)] }));
    expect(button(/Play$/)).toBeEnabled();
    expect(button(/Next$/)).toBeEnabled();
  });

  test('Play/Pause and Next drive the player', () => {
    usePlayerStore.setState({ playlist: [track(1), track(2)] });
    renderBig();
    click(/Play$/);
    click(/Next$/);
    expect(actions.togglePlayPause).toHaveBeenCalledTimes(1);
    expect(actions.playNext).toHaveBeenCalledWith({ manual: true });
  });

  test('Surprise plays the tracks from GET /surprise', async () => {
    renderBig();
    click(/Surprise$/);
    expect(actions.unlockForGesture).toHaveBeenCalled();
    await playedWith([track(1), track(2)]);
    expect(actions.setQueueSource).not.toHaveBeenCalled();
  });

  test('Surprise says so when the server sends no tracks', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // What GET /surprise answers on main today: the playlist list.
    apiService.getSurprise.mockResolvedValue({ data: [{ id: 1, name: 'x' }] });
    renderBig();
    click(/Surprise$/);
    expect(await screen.findByText('Surprise isn’t available')).toBeInTheDocument();
    expect(actions.addTracks).not.toHaveBeenCalled();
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

  test.each([[/Search$/], [/Favorites$/], [/Recent$/]])('Exit stays last in the top bar after %s', async (tile) => {
    const { baseElement } = renderBig();
    click(tile);
    expect(baseElement.querySelector('.big-bar').lastChild).toHaveTextContent('Exit');
    await act(async () => {});
  });
});

describe('favorites and recent', () => {
  test('Favorites lists large rows in the order served, and plays each kind', async () => {
    apiService.getFavorites.mockResolvedValue({ data: [
      { kind: 'collection', item: { id: 40, name: 'Summer' } },
      { kind: 'track', item: { ...track(6), artist: { name: 'Björk' } } },
      { kind: 'artist', item: { id: 20, name: 'The Beatles' } },
      { kind: 'album', item: null },
    ] });
    const { baseElement } = renderBig();
    click(/Favorites$/);
    await screen.findByText('Summer');
    expect([...baseElement.querySelectorAll('.big-row-title')].map((n) => n.textContent))
      .toEqual(['Summer', 'Track 6', 'The Beatles']);

    fireEvent.click(screen.getByText('Summer'));
    await playedWith([track(5)]);
    expect(apiService.getRandomScopeTracks).toHaveBeenCalledWith('collection', 40);
    expect(actions.setQueueSource).toHaveBeenCalledWith({ type: 'collection', id: 40 });
    await waitFor(() => expect(onTiles()).toBe(true));

    click(/Favorites$/);
    fireEvent.click(await screen.findByText('Track 6'));
    await playedWith([expect.objectContaining({ id: 6 })]);
  });

  test('Recent lists newest albums, follows the profile filter and plays one in order', async () => {
    useProfileFilterStore.setState({ activeProfileId: 2 });
    renderBig();
    click(/Recent$/);
    fireEvent.click(await screen.findByText('Abbey Road'));
    expect(apiService.getNewestAlbums).toHaveBeenCalledWith(30, 0, 2);
    await playedWith([track(3)]);
    expect(actions.setQueueSource).toHaveBeenCalledWith({ type: 'album', id: 10 });
  });

  test('a failed list offers a retry, and Back returns to the tiles', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    apiService.getFavorites.mockRejectedValueOnce(new Error('offline'));
    renderBig();
    click(/Favorites$/);
    fireEvent.click(await screen.findByText(/Tap to retry/));
    expect(await screen.findByText('Nothing here yet.')).toBeInTheDocument();
    click('Back');
    expect(onTiles()).toBe(true);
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
  const key = (label) => click(new RegExp(`^${label}`));

  test('re-ranks on every tap; Undo and Clear step back', async () => {
    const { baseElement } = await openSearch();
    key('A–F'); // b
    expect(titles(baseElement)).toEqual(['Abbey Road', 'Beach Day', 'The Beatles']);
    key('A–F'); // e
    key('A–F'); // a
    key('S–Z'); // t
    expect(titles(baseElement)).toEqual(['The Beatles']);
    click('⌫ Undo');
    // Back to three taps: abb, bea and bea again all fall in A–F.
    expect(titles(baseElement)).toEqual(['Abbey Road', 'Beach Day', 'The Beatles']);
    click('Clear');
    expect(titles(baseElement)).toEqual([]);
    expect(screen.getByText('Tap each letter’s range')).toBeInTheDocument();
  });

  test('always has the same number of rows, filled or not', async () => {
    const { baseElement } = await openSearch();
    expect(baseElement.querySelectorAll('.big-rows > *')).toHaveLength(4);
    key('A–F');
    expect(baseElement.querySelectorAll('.big-rows > *')).toHaveLength(4);
  });

  const expectEmptySearch = (root) => {
    expect(screen.getByTestId('big-taps').textContent).toBe('Tap each letter’s range');
    expect(titles(root)).toEqual([]);
  };
  // Taps in both layouts, ending on the 4-key one.
  const tapBothLayouts = () => {
    click('Switch to 6 ranges');
    key('A–D');
    click('Switch to 4 ranges');
    key('A–F');
  };
  const expectBothLayoutsEmpty = (root) => {
    expectEmptySearch(root);
    click('Switch to 6 ranges');
    expectEmptySearch(root);
    click('Switch to 4 ranges');
  };

  test('Search opens empty in both layouts after Close', async () => {
    const { baseElement } = await openSearch();
    tapBothLayouts();
    click('Close');
    click(/Search$/);
    expectBothLayoutsEmpty(baseElement);
  });

  test('Search opens empty in both layouts after playing a result', async () => {
    const { baseElement } = await openSearch();
    tapBothLayouts();
    fireEvent.click(screen.getByText('Abbey Road'));
    await waitFor(() => expect(onTiles()).toBe(true));
    click(/Search$/);
    expectBothLayoutsEmpty(baseElement);
  });

  test('Search opens empty in both layouts after Exit and return', async () => {
    const first = await openSearch();
    tapBothLayouts();
    click('Exit');
    first.unmount();

    const { baseElement } = renderBig();
    click(/Search$/);
    expectBothLayoutsEmpty(baseElement);
  });

  test('the layout switch offers six ranges, each layout keeping its own search', async () => {
    const { baseElement } = await openSearch();
    key('A–F');
    click('Switch to 6 ranges');
    expect(baseElement.querySelectorAll('.big-key')).toHaveLength(6);
    expect(titles(baseElement)).toEqual([]);
    key('A–D'); // b
    key('E–H'); // e
    expect(titles(baseElement)).toEqual(['Beach Day', 'The Beatles']);
    click('Switch to 4 ranges');
    expect(baseElement.querySelectorAll('.big-key')).toHaveLength(4);
    expect(screen.getByTestId('big-taps')).toHaveTextContent('A–F');
    click('Switch to 6 ranges');
    expect(screen.getByTestId('big-taps')).toHaveTextContent('A–D E–H');
  });

  test.each([
    ['The Beatles', () => apiService.getRandomScopeTracks, ['artist', 20], 5, { type: 'artist', id: 20 }],
    ['Abbey Road', () => apiService.getAlbum, [10, { summary: false }], 3, { type: 'album', id: 10 }],
    ['Beach Day', () => apiService.getPlaylist, [30], 4, { type: 'playlist', id: 30 }],
  ])('tapping %s plays it now and returns to the tiles', async (name, fetcher, args, trackId, source) => {
    await openSearch();
    key('A–F');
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
    key('A–F');
    fireEvent.click(screen.getByText('Abbey Road'));
    expect(await screen.findByText('Couldn’t play that')).toBeInTheDocument();
    expect(screen.getByText('Abbey Road')).toBeInTheDocument();
    expect(screen.getByTestId('big-taps').textContent).toBe('A–F');
    // The message goes away as soon as the search changes.
    key('A–F');
    expect(screen.queryByText('Couldn’t play that')).not.toBeInTheDocument();
    expect(screen.getByText(/found$/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Abbey Road'));
    await screen.findByText('Couldn’t play that');
    click('Switch to 6 ranges');
    expect(screen.queryByText('Couldn’t play that')).not.toBeInTheDocument();
  });

  test('only the latest tapped row plays', async () => {
    let releaseAlbum;
    apiService.getAlbum.mockImplementation(() => new Promise((resolve) => { releaseAlbum = resolve; }));
    await openSearch();
    key('A–F');
    fireEvent.click(screen.getByText('Abbey Road'));
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Beach Day'));
    await waitFor(() => expect(actions.addTracks).toHaveBeenCalledTimes(1));
    await act(async () => releaseAlbum({ data: { tracks: [track(3)] } }));
    expect(actions.addTracks).toHaveBeenCalledTimes(1);
  });

  test('Exit while a row is loading cancels the play', async () => {
    let releaseAlbum;
    apiService.getAlbum.mockImplementation(() => new Promise((resolve) => { releaseAlbum = resolve; }));
    await openSearch();
    key('A–F');
    fireEvent.click(screen.getByText('Abbey Road'));
    click('Exit');
    await act(async () => releaseAlbum({ data: { tracks: [track(3)] } }));
    expect(actions.addTracks).not.toHaveBeenCalled();
  });

  test('closing search while a row loads still plays it', async () => {
    let releaseAlbum;
    apiService.getAlbum.mockImplementation(() => new Promise((resolve) => { releaseAlbum = resolve; }));
    await openSearch();
    key('A–F');
    fireEvent.click(screen.getByText('Abbey Road'));
    click('Close');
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

import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Album from './Album';
import { usePlayerStore } from '../stores/playerStore';
import { useAuthStore } from '../stores/authStore';
import { useFavoritesStore } from '../stores/favoritesStore';
import { apiService } from '../services/api';

// jsdom doesn't implement scrollIntoView at all.
Element.prototype.scrollIntoView = vi.fn();

import { useSpotifyVisibilityStore } from '../stores/spotifyVisibilityStore';
vi.mock('../components/TagsSection', () => ({ default: () => null }));
vi.mock('../components/NotesSection', () => ({ default: () => null }));
vi.mock('../components/AddToCollectionModal', () => ({ default: () => null }));
vi.mock('../services/api', () => ({
  apiService: {
    getAlbum: vi.fn(),
    getAdjacentAlbums: vi.fn(),
    getImageUrl: () => 'http://example.com/image.jpg',
    makeTrackSingle: vi.fn(),
    getSpotifyAlbumFill: vi.fn(),
    getAlbumSummary: vi.fn(),
  },
}));

// #72 album fill: eligibility is stubbed; ineligible by default.
const spotifyEligible = { value: false };
vi.mock('../player/spotify/useCanPlaySpotify', () => ({ useCanPlaySpotify: () => spotifyEligible.value }));

const albumData = {
  artist: { id: 5, name: 'Album Artist' },
  album: { id: 10, title: 'Test Album', image_path: 'a.jpg' },
  tracks: [
    { id: 1, title: 'Track One', duration: 180, artist: { id: 5, name: 'Album Artist' }, album: { id: 10, title: 'Test Album', artist: { id: 5, name: 'Album Artist' } } },
    { id: 2, title: 'Track Two', duration: 200, artist: { id: 5, name: 'Album Artist' }, album: { id: 10, title: 'Test Album', artist: { id: 5, name: 'Album Artist' } } },
  ],
  summary: {},
  secondary_artists: [],
};

const renderAlbum = (initialEntries = ['/album/10']) =>
  render(
    <MemoryRouter initialEntries={initialEntries}>
      <Routes>
        <Route path="/album/:id" element={<Album />} />
      </Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  apiService.getAlbum.mockResolvedValue({ data: albumData });
  apiService.getAdjacentAlbums.mockResolvedValue({ data: { prev: null, next: null } });
  apiService.getAlbumSummary.mockClear().mockResolvedValue({ data: { summary: null } });
  useAuthStore.setState({ isAdmin: false, isAuthenticated: true });
  useFavoritesStore.setState({ isFavorite: () => false, toggleFavorite: vi.fn() });
  Element.prototype.scrollIntoView.mockClear();
});

describe('Album page — scrolling to the track that arrived playing (from the mobile now-playing tap)', () => {
  test('scrolls the matching track into view when navigated here with scrollToTrackId state', async () => {
    renderAlbum([{ pathname: '/album/10', state: { scrollToTrackId: 2 } }]);
    await screen.findByText('Test Album');

    // waitFor, not a bare expect: the scroll runs in an effect keyed on the loaded
    // album, and findByText can resolve on the commit before that effect flushes.
    // On a loaded machine the bare assertion won the race and failed intermittently.
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith(
      // 'start' so the row lands below the fixed header, matching the
      // .scroll-below-fixed-header convention used elsewhere (AdminCollection).
      expect.objectContaining({ block: 'start' })
    ));
  });

  test('does not scroll when there is no scrollToTrackId in location state', async () => {
    renderAlbum();
    await screen.findByText('Test Album');

    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  test('does not scroll when scrollToTrackId does not match any track on this album', async () => {
    renderAlbum([{ pathname: '/album/10', state: { scrollToTrackId: 999 } }]);
    await screen.findByText('Test Album');

    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });
});

describe('Album page — Overtone menu item', () => {
  test('shows Overtone in the overflow menu when the album has a musicbrainz_id', async () => {
    apiService.getAlbum.mockResolvedValue({
      data: { ...albumData, album: { ...albumData.album, musicbrainz_id: 'xyz-789' } },
    });
    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.click(screen.getByRole('button', { name: 'More options' }));

    expect(screen.getByRole('button', { name: '🔍 Overtone' })).toBeInTheDocument();
  });

  test('does not show Overtone in the overflow menu when the album has no musicbrainz_id', async () => {
    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.click(screen.getByRole('button', { name: 'More options' }));

    expect(screen.queryByRole('button', { name: '🔍 Overtone' })).not.toBeInTheDocument();
  });

  test('clicking Overtone opens it in a modal instead of navigating', async () => {
    apiService.getAlbum.mockResolvedValue({
      data: { ...albumData, album: { ...albumData.album, musicbrainz_id: 'xyz-789' } },
    });
    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.click(screen.getByRole('button', { name: '🔍 Overtone' }));

    expect(screen.getByTitle('Overtone')).toHaveAttribute('src', 'https://patf.com/overtone/release/xyz-789');
  });
});

describe('Album page', () => {
  test('Add to Queue calls addTracks with flashActivity', async () => {
    const addTracks = vi.fn();
    usePlayerStore.setState({ addTracks, currentTrack: null });

    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.click(screen.getByText('➕ Add to Queue'));

    expect(addTracks).toHaveBeenCalledWith(albumData.tracks, false, { flashActivity: true });
  });

  test('the default Play button appends to the queue, jumps to it, and does not clear the existing queue', async () => {
    const addTracks = vi.fn();
    usePlayerStore.setState({ addTracks, currentTrack: null });

    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));

    expect(addTracks).toHaveBeenCalledWith(albumData.tracks, false, { flashActivity: true, playImmediately: true });
  });

  test('registers the album tracks as pageTracks once loaded, so the footer play button can fall back to them', async () => {
    renderAlbum();
    await screen.findByText('Test Album');

    expect(usePlayerStore.getState().pageTracks).toEqual(albumData.tracks);
  });

  test('clears pageTracks on unmount so a stale album cannot be played from elsewhere', async () => {
    const { unmount } = renderAlbum();
    await screen.findByText('Test Album');

    unmount();

    expect(usePlayerStore.getState().pageTracks).toEqual([]);
  });
});

describe('Album page — queueSource', () => {
  test('Play tags queueSource with this album, whether or not it was opened from a collection', async () => {
    const addTracks = vi.fn();
    const setQueueSource = vi.fn();
    usePlayerStore.setState({ addTracks, setQueueSource, currentTrack: null });

    renderAlbum([{ pathname: '/album/10', state: { collectionId: 7 } }]);
    await screen.findByText('Test Album');

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));

    expect(setQueueSource).toHaveBeenCalledWith({ type: 'album', id: 10 });
  });

  test('Play tags queueSource the same way when opened outside a collection', async () => {
    const addTracks = vi.fn();
    const setQueueSource = vi.fn();
    usePlayerStore.setState({ addTracks, setQueueSource, currentTrack: null });

    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));

    expect(setQueueSource).toHaveBeenCalledWith({ type: 'album', id: 10 });
  });
});

describe('Album page — compilation secondary-artist suppression', () => {
  const baseData = {
    artist: { id: 5, name: 'Album Artist' },
    tracks: albumData.tracks,
    summary: {},
    secondary_artists: [{ id: 8, name: 'Featured Artist', role: 'featured' }],
  };

  test('shows "Also featuring" when album is not a compilation', async () => {
    apiService.getAlbum.mockResolvedValue({
      data: { ...baseData, album: { id: 10, title: 'Test Album', image_path: 'a.jpg', is_compilation: false } },
    });
    renderAlbum();
    await screen.findByText('Test Album');
    expect(screen.getByText(/Also featuring/)).toBeInTheDocument();
  });

  test('hides "Also featuring" when album is a compilation with no other credited artists', async () => {
    apiService.getAlbum.mockResolvedValue({
      data: { ...baseData, album: { id: 10, title: 'Test Album', image_path: 'a.jpg', is_compilation: true }, compilation_artists: [] },
    });
    renderAlbum();
    await screen.findByText('Test Album');
    expect(screen.queryByText(/Also featuring/)).not.toBeInTheDocument();
  });

  test('shows "Featuring" (not "Also featuring") with track-level artists when album is a compilation', async () => {
    apiService.getAlbum.mockResolvedValue({
      data: {
        ...baseData,
        album: { id: 10, title: 'Test Album', image_path: 'a.jpg', is_compilation: true },
        compilation_artists: [{ id: 200, name: 'Steppenwolf' }, { id: 201, name: 'The Byrds' }],
      },
    });
    renderAlbum();
    await screen.findByText('Test Album');
    expect(screen.getByText('Featuring:')).toBeInTheDocument();
    expect(screen.queryByText(/Also featuring/)).not.toBeInTheDocument();
    expect(screen.getByText('Steppenwolf')).toBeInTheDocument();
    expect(screen.getByText('The Byrds')).toBeInTheDocument();
  });
});

describe('Album page — compilation artist heading', () => {
  test('keeps the album\'s own artist (e.g. Various Artists) as the heading for a compilation album', async () => {
    apiService.getAlbum.mockResolvedValue({
      data: {
        ...albumData,
        album: { ...albumData.album, is_compilation: true },
        compilation_artists: [{ id: 200, name: 'Steppenwolf' }, { id: 201, name: 'The Byrds' }],
      },
    });
    renderAlbum();
    await screen.findByText('Test Album');
    expect(screen.getByText('Album Artist')).toBeInTheDocument();
    expect(screen.getByText('Steppenwolf')).toBeInTheDocument();
    expect(screen.getByText('The Byrds')).toBeInTheDocument();
  });

  test('renders the normal artist heading for a non-compilation album', async () => {
    apiService.getAlbum.mockResolvedValue({ data: albumData });
    renderAlbum();
    await screen.findByText('Test Album');
    expect(screen.getByText('Album Artist')).toBeInTheDocument();
  });
});

describe('Album page — collaborators in the artist heading', () => {
  test('lists collaborator-role artists alongside the primary artist in the heading, not in "Also featuring"', async () => {
    apiService.getAlbum.mockResolvedValue({
      data: {
        artist: { id: 5, name: 'Elton John' },
        album: { id: 10, title: 'Test Album', image_path: 'a.jpg', is_compilation: false },
        tracks: albumData.tracks,
        summary: {},
        secondary_artists: [{ id: 9, name: 'Leon Russell', role: 'collaborator' }],
      },
    });
    renderAlbum();
    await screen.findByText('Test Album');
    expect(screen.getByText('Elton John')).toBeInTheDocument();
    expect(screen.getByText('Leon Russell')).toBeInTheDocument();
    expect(screen.queryByText(/Also featuring/)).not.toBeInTheDocument();
  });
});

describe('Album page — collection links', () => {
  test('shows a link for each collection the album belongs to', async () => {
    apiService.getAlbum.mockResolvedValue({
      data: {
        ...albumData,
        collections: [
          { id: 3, name: 'Road Trip Mix' },
          { id: 7, name: 'Desert Island Discs' },
        ],
      },
    });
    renderAlbum();
    await screen.findByText('Test Album');

    expect(screen.getByText('Road Trip Mix')).toBeInTheDocument();
    expect(screen.getByText('Desert Island Discs')).toBeInTheDocument();
  });

  test('navigates to the collection page when a collection link is clicked', async () => {
    apiService.getAlbum.mockResolvedValue({
      data: { ...albumData, collections: [{ id: 3, name: 'Road Trip Mix' }] },
    });
    render(
      <MemoryRouter initialEntries={['/album/10']}>
        <Routes>
          <Route path="/album/:id" element={<Album />} />
          <Route path="/collection/:id" element={<div>Collection Page</div>} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findByText('Test Album');

    fireEvent.click(screen.getByText('Road Trip Mix'));

    expect(await screen.findByText('Collection Page')).toBeInTheDocument();
  });

  test('renders nothing when the album has no collections', async () => {
    apiService.getAlbum.mockResolvedValue({ data: { ...albumData, collections: [] } });
    renderAlbum();
    await screen.findByText('Test Album');

    expect(screen.queryByText(/In collections/)).not.toBeInTheDocument();
  });

  test('renders nothing when collections is omitted entirely', async () => {
    apiService.getAlbum.mockResolvedValue({ data: albumData });
    renderAlbum();
    await screen.findByText('Test Album');

    expect(screen.queryByText(/In collections/)).not.toBeInTheDocument();
  });
});

describe('Album page — header context menu', () => {
  test('right-clicking the header shows Add to Collection and Favorite', async () => {
    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.contextMenu(screen.getByText('Test Album').closest('.media-page-header'));

    expect(screen.getByText('▣ Add to Collection')).toBeInTheDocument();
    expect(screen.getByText('☆ Add to Favorites')).toBeInTheDocument();
  });

  test('shows neither Add to Collection nor Favorite when logged out', async () => {
    useAuthStore.setState({ isAdmin: false, isAuthenticated: false });
    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.contextMenu(screen.getByText('Test Album').closest('.media-page-header'));

    expect(screen.queryByText('▣ Add to Collection')).not.toBeInTheDocument();
    expect(screen.queryByText(/Favorites/)).not.toBeInTheDocument();
  });

  test('does not open the menu backdrop at all when logged out and there is no musicbrainz_id (nothing in it would show)', async () => {
    useAuthStore.setState({ isAdmin: false, isAuthenticated: false });
    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.contextMenu(screen.getByText('Test Album').closest('.media-page-header'));

    expect(screen.queryByTestId('album-header-menu-backdrop')).not.toBeInTheDocument();
  });

  test('still opens when logged out if the album has a musicbrainz_id (Overtone needs no account)', async () => {
    useAuthStore.setState({ isAdmin: false, isAuthenticated: false });
    apiService.getAlbum.mockResolvedValue({
      data: { ...albumData, album: { ...albumData.album, musicbrainz_id: 'xyz-789' } },
    });
    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.contextMenu(screen.getByText('Test Album').closest('.media-page-header'));

    expect(screen.getByTestId('album-header-menu-backdrop')).toBeInTheDocument();
    expect(screen.getByText('🔍 Overtone')).toBeInTheDocument();
    expect(screen.queryByText('▣ Add to Collection')).not.toBeInTheDocument();
    expect(screen.queryByText('📤 Share')).not.toBeInTheDocument();
  });

  test('clicking Favorite calls toggleFavorite with the album kind/id', async () => {
    const toggleFavorite = vi.fn();
    useFavoritesStore.setState({ isFavorite: () => false, toggleFavorite });
    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.contextMenu(screen.getByText('Test Album').closest('.media-page-header'));
    fireEvent.click(screen.getByText('☆ Add to Favorites'));

    expect(toggleFavorite).toHaveBeenCalledWith('album', albumData.album.id, expect.objectContaining({ id: albumData.album.id, title: albumData.album.title }));
  });

  test('Edit shows only for admins', async () => {
    useAuthStore.setState({ isAdmin: true, isAuthenticated: true });
    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.contextMenu(screen.getByText('Test Album').closest('.media-page-header'));

    expect(screen.getByText('✎ Edit')).toBeInTheDocument();
    expect(screen.getByText('✎ Edit').parentElement.lastElementChild).toBe(screen.getByText('✎ Edit'));
  });

  test('Edit is absent for a non-admin', async () => {
    useAuthStore.setState({ isAdmin: false, isAuthenticated: true });
    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.contextMenu(screen.getByText('Test Album').closest('.media-page-header'));

    expect(screen.queryByText('✎ Edit')).not.toBeInTheDocument();
  });

  test('Share shows only when authenticated', async () => {
    useAuthStore.setState({ isAdmin: false, isAuthenticated: true });
    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.contextMenu(screen.getByText('Test Album').closest('.media-page-header'));

    expect(screen.getByText('📤 Share')).toBeInTheDocument();
  });
});

describe('Album page — Make Single', () => {
  test('does not show the Make Single menu item for non-admins', async () => {
    useAuthStore.setState({ isAdmin: false, isAuthenticated: true });
    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.contextMenu(screen.getByText(/Track One/).closest('.track-item'));

    expect(screen.queryByText(/Make Single/)).not.toBeInTheDocument();
  });

  test('shows the Make Single menu item for admins and removes the track from the list on success', async () => {
    useAuthStore.setState({ isAdmin: true, isAuthenticated: true });
    window.confirm = vi.fn(() => true);
    apiService.makeTrackSingle.mockResolvedValue({ data: {} });
    renderAlbum();
    await screen.findByText('Test Album');

    fireEvent.contextMenu(screen.getByText(/Track One/).closest('.track-item'));
    expect(screen.getByText('🎵 Make Single')).toBeInTheDocument();
    fireEvent.click(screen.getByText('🎵 Make Single'));

    await waitFor(() => expect(screen.queryByText(/Track One/)).not.toBeInTheDocument());
    expect(screen.getByText(/Track Two/)).toBeInTheDocument();
  });
});

describe('Album page — Spotify fill (#72)', () => {
  const libTrack = (id, title, track_number) => ({
    id, title, track_number, duration: 180,
    artist: { id: 5, name: 'Album Artist' }, album: { id: 10, title: 'Test Album', artist: { id: 5, name: 'Album Artist' } },
  });
  const fillTrack = (position, name) => ({
    position, uri: `spotify:track:p${position}`, id: `p${position}`, name,
    artists: [{ id: 'aa', name: 'Album Artist' }], album: { id: 'sp', name: 'Test Album', imageUrl: null }, durationMs: 200000,
  });
  const fill = {
    configured: true, spotifyAlbum: { id: 'sp', name: 'Test Album', imageUrl: null },
    tracks: [fillTrack(1, 'Spot One'), fillTrack(2, 'Spot Two'), fillTrack(11, 'Spot Eleven')],
    libraryPositions: { 1: 10 },
  };
  const rowTitles = () => [...document.querySelectorAll('.track-title')].map((el) => el.textContent);

  beforeEach(() => {
    spotifyEligible.value = true;
    window.innerWidth = 1024;
    apiService.getAlbum.mockResolvedValue({ data: { ...albumData, tracks: [libTrack(1, 'Library Ten', '10')] } });
    apiService.getSpotifyAlbumFill.mockReset();
    apiService.getSpotifyAlbumFill.mockResolvedValue({ data: fill });
  });
  afterEach(() => {
    spotifyEligible.value = false;
    window.innerWidth = 1024;
  });

  test('eligible desktop: Spotify tracks appear in their positions, numbered in order, with a Spotify marker', async () => {
    renderAlbum();
    await screen.findByText(/Spot Eleven/);
    const titles = rowTitles();
    expect(titles.map((t) => t.slice(0, 3))).toEqual(['01.', '02.', '03.', '04.']);
    expect(titles[0]).toContain('Spot One');
    expect(titles[2]).toContain('Library Ten');
    expect(titles[3]).toContain('Spot Eleven');
    expect(titles[0]).not.toContain('Album Artist');
    expect(document.querySelectorAll('.track-spotify-marker')).toHaveLength(3);
    expect(apiService.getSpotifyAlbumFill).toHaveBeenCalledWith(10);
  });

  test('header Spotify pill off: no fill request, library tracks only', async () => {
    useSpotifyVisibilityStore.setState({ show: false });
    try {
      renderAlbum();
      await screen.findByText(/Library Ten/);
      await act(async () => {});
      expect(apiService.getSpotifyAlbumFill).not.toHaveBeenCalled();
      expect(document.querySelectorAll('.track-spotify-marker')).toHaveLength(0);
    } finally {
      useSpotifyVisibilityStore.setState({ show: true });
    }
  });

  test('Play album queues the merged list in order', async () => {
    const addTracks = vi.fn();
    usePlayerStore.setState({ addTracks, setQueueSource: vi.fn(), currentTrack: null });
    renderAlbum();
    await screen.findByText(/Spot Eleven/);
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    const queued = addTracks.mock.calls[0][0];
    expect(queued.map((t) => t.uri ?? t.id)).toEqual(['spotify:track:p1', 'spotify:track:p2', 1, 'spotify:track:p11']);
  });

  test('a playing Spotify track highlights only its own row', async () => {
    usePlayerStore.setState({ currentTrack: { source: 'spotify', uri: 'spotify:track:p2', title: 'Spot Two', artist: { name: 'Album Artist' } } });
    renderAlbum();
    await screen.findByText(/Spot Eleven/);
    const playing = [...document.querySelectorAll('.track-title')].filter((el) => el.style.color === 'rgb(29, 78, 216)');
    expect(playing.map((el) => el.textContent)).toEqual([expect.stringContaining('Spot Two')]);
    usePlayerStore.setState({ currentTrack: null });
  });

  test('Make Single asks for a fresh fill so the emptied position fills', async () => {
    useAuthStore.setState({ isAdmin: true, isAuthenticated: true });
    window.confirm = vi.fn(() => true);
    apiService.makeTrackSingle.mockResolvedValue({ data: {} });
    apiService.getAlbum.mockResolvedValue({ data: { ...albumData, tracks: [libTrack(2, 'Library Three', '3'), libTrack(1, 'Library Ten', '10')] } });
    apiService.getSpotifyAlbumFill
      .mockResolvedValueOnce({ data: { ...fill, libraryPositions: { 1: 10, 2: 3 } } })
      .mockResolvedValueOnce({ data: { ...fill, tracks: [...fill.tracks, fillTrack(3, 'Spot Three')], libraryPositions: { 1: 10 } } });
    renderAlbum();
    await screen.findByText(/Spot Eleven/);
    fireEvent.contextMenu(screen.getByText(/Library Three/).closest('.track-item'));
    fireEvent.click(screen.getByText('🎵 Make Single'));
    await screen.findByText(/Spot Three/);
    expect(screen.queryByText(/Library Three/)).toBeNull();
    expect(apiService.getSpotifyAlbumFill).toHaveBeenCalledTimes(2);
  });

  test('scroll-to-track scrolls again once when the fill arrives after it', async () => {
    let resolveFill;
    apiService.getSpotifyAlbumFill.mockReturnValue(new Promise((r) => { resolveFill = r; }));
    renderAlbum([{ pathname: '/album/10', state: { scrollToTrackId: 1 } }]);
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1));
    resolveFill({ data: fill });
    await screen.findByText(/Spot Eleven/);
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(2));
  });

  test('ineligible or mobile: no fill request, tracks unchanged', async () => {
    spotifyEligible.value = false;
    const { unmount } = renderAlbum();
    await screen.findByText(/Library Ten/);
    unmount();
    spotifyEligible.value = true;
    window.innerWidth = 375;
    renderAlbum();
    await screen.findByText(/Library Ten/);
    await new Promise((r) => setTimeout(r, 0));
    expect(apiService.getSpotifyAlbumFill).not.toHaveBeenCalled();
    expect(screen.queryByText(/Spot One/)).toBeNull();
  });
});

describe('Album page — Wikipedia summary retry', () => {
  test('shows the summary fetched again when the album response came back without one', async () => {
    apiService.getAlbum.mockResolvedValue({ data: { ...albumData, summary: null } });
    apiService.getAlbumSummary.mockResolvedValue({
      data: { summary: { summary: 'Test Album is an album by Album Artist.', url: 'https://en.wikipedia.org/wiki/Test_Album' } },
    });
    renderAlbum();

    expect(await screen.findByText(/Test Album is an album by Album Artist\./)).toBeInTheDocument();
    expect(apiService.getAlbumSummary).toHaveBeenCalledWith('10');
  });

  test('does not fetch the summary again when the album response already has one', async () => {
    apiService.getAlbum.mockResolvedValue({
      data: { ...albumData, summary: { summary: 'Already here.', url: 'https://en.wikipedia.org/wiki/X' } },
    });
    renderAlbum();

    expect(await screen.findByText(/Already here\./)).toBeInTheDocument();
    expect(apiService.getAlbumSummary).not.toHaveBeenCalled();
  });
});

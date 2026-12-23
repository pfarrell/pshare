import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation, Link } from 'react-router-dom';
import Artist from './Artist';
import { useAuthStore } from '../stores/authStore';
import { useFavoritesStore } from '../stores/favoritesStore';
import { usePlayerStore } from '../stores/playerStore';
import { apiService } from '../services/api';

import { useArtistAlbumSortStore } from '../stores/artistAlbumSortStore';
import { useSpotifyVisibilityStore } from '../stores/spotifyVisibilityStore';
vi.mock('../components/TagsSection', () => ({ default: () => null }));
vi.mock('../components/AddToCollectionModal', () => ({ default: () => null }));
vi.mock('../services/api', () => ({
  apiService: {
    getArtist: vi.fn(),
    getImageUrl: () => 'http://example.com/image.jpg',
    getRandomScopeTracks: vi.fn(),
    getTopArtistTracks: vi.fn(),
    getSpotifyArtistAlbums: vi.fn(),
    getArtistSummary: vi.fn(),
  },
}));

// Spotify artist albums (#72): eligibility is stubbed; ineligible by default.
const spotifyEligible = { value: false };
vi.mock('../player/spotify/useCanPlaySpotify', () => ({ useCanPlaySpotify: () => spotifyEligible.value }));

const artistData = {
  artist: { id: 1, name: 'Test Artist', image_path: 'a.jpg' },
  summary: {},
  singles: [],
  appears_on: [],
  performances: [],
  related_artists: [],
  members: [],
  group_albums: [],
  similar_artists: [],
};

const LocationProbe = () => {
  const loc = useLocation();
  return <div data-testid="location">{loc.pathname + loc.search}</div>;
};

const renderArtist = (url = '/artist/1') =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <LocationProbe />
      <Routes>
        <Route path="/artist/:id" element={<Artist />} />
      </Routes>
    </MemoryRouter>
  );

const album = (id, title, release_year) => ({
  id,
  title,
  release_year,
  image_path: `${id}.jpg`,
  artist: { id: 1, name: 'Test Artist' },
  track_count: 10,
});

beforeEach(() => {
  useAuthStore.setState({ isAdmin: false, isAuthenticated: true });
  useFavoritesStore.setState({ isFavorite: () => false, toggleFavorite: vi.fn() });
  usePlayerStore.setState({ addTracks: vi.fn(), setQueueSource: vi.fn() });
  apiService.getRandomScopeTracks.mockResolvedValue({ data: { tracks: [] } });
  apiService.getArtistSummary.mockClear().mockResolvedValue({ data: { summary: null } });
});

describe('Artist page — Overtone menu item', () => {
  test('shows Overtone in the overflow menu when the artist has a musicbrainz_id', async () => {
    apiService.getArtist.mockResolvedValue({
      data: { ...artistData, artist: { ...artistData.artist, musicbrainz_id: 'abc-123' }, albums: [] },
    });
    renderArtist();
    await screen.findByText('Test Artist');

    await userEvent.click(screen.getByRole('button', { name: 'More options' }));

    expect(screen.getByRole('button', { name: '🔍 Overtone' })).toBeInTheDocument();
  });

  test('does not show Overtone in the overflow menu when the artist has no musicbrainz_id', async () => {
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [] } });
    renderArtist();
    await screen.findByText('Test Artist');

    await userEvent.click(screen.getByRole('button', { name: 'More options' }));

    expect(screen.queryByRole('button', { name: '🔍 Overtone' })).not.toBeInTheDocument();
  });

  test('clicking Overtone opens it in a modal instead of navigating', async () => {
    apiService.getArtist.mockResolvedValue({
      data: { ...artistData, artist: { ...artistData.artist, musicbrainz_id: 'abc-123' }, albums: [] },
    });
    renderArtist();
    await screen.findByText('Test Artist');

    await userEvent.click(screen.getByRole('button', { name: 'More options' }));
    await userEvent.click(screen.getByRole('button', { name: '🔍 Overtone' }));

    expect(screen.getByTitle('Overtone')).toHaveAttribute('src', 'https://patf.com/overtone/entity/abc-123');
  });
});

describe('Artist page — dated/undated album divider', () => {
  test('renders a divider once when the album list mixes dated and undated albums', async () => {
    apiService.getArtist.mockResolvedValue({
      data: {
        ...artistData,
        albums: [
          album(1, 'Dated Two', '1975'),
          album(2, 'Dated One', '1970'),
          album(3, 'Undated A', null),
          album(4, 'Undated B', null),
        ],
      },
    });

    renderArtist();
    await screen.findByText('Dated Two');

    expect(document.querySelectorAll('.album-year-divider')).toHaveLength(1);
  });

  test('does not render a divider when every album has a year', async () => {
    apiService.getArtist.mockResolvedValue({
      data: {
        ...artistData,
        albums: [album(1, 'Dated Two', '1975'), album(2, 'Dated One', '1970')],
      },
    });

    renderArtist();
    await screen.findByText('Dated Two');

    expect(document.querySelectorAll('.album-year-divider')).toHaveLength(0);
  });

  test('does not render a divider when no album has a year', async () => {
    apiService.getArtist.mockResolvedValue({
      data: {
        ...artistData,
        albums: [album(1, 'Undated A', null), album(2, 'Undated B', '0')],
      },
    });

    renderArtist();
    await screen.findByText('Undated A');

    expect(document.querySelectorAll('.album-year-divider')).toHaveLength(0);
  });

  test('does not render a divider for a single-album list', async () => {
    apiService.getArtist.mockResolvedValue({
      data: {
        ...artistData,
        albums: [album(1, 'Only Album', null)],
      },
    });

    renderArtist();
    await screen.findByText('Only Album');

    expect(document.querySelectorAll('.album-year-divider')).toHaveLength(0);
  });
});

describe('Artist page — group discography sections', () => {
  test('renders a "With <Group>" section for each group in group_albums', async () => {
    apiService.getArtist.mockResolvedValue({
      data: {
        ...artistData,
        albums: [],
        group_albums: [
          { group: { id: 5, name: 'Crazy Horse' }, albums: [album(10, 'Zuma', '1975')] },
        ],
      },
    });

    renderArtist();
    await screen.findByText('Test Artist');

    expect(screen.getByText('With Crazy Horse')).toBeInTheDocument();
    expect(screen.getByText('Zuma')).toBeInTheDocument();
  });

  test('renders one section per group when the artist belongs to multiple groups', async () => {
    apiService.getArtist.mockResolvedValue({
      data: {
        ...artistData,
        albums: [],
        group_albums: [
          { group: { id: 5, name: 'Crazy Horse' }, albums: [album(10, 'Zuma', '1975')] },
          { group: { id: 6, name: 'CSNY' }, albums: [album(11, 'Deja Vu', '1970')] },
        ],
      },
    });

    renderArtist();
    await screen.findByText('Test Artist');

    expect(screen.getByText('With Crazy Horse')).toBeInTheDocument();
    expect(screen.getByText('With CSNY')).toBeInTheDocument();
  });

  test('navigates to the group\'s artist page when its section header is clicked', async () => {
    apiService.getArtist.mockResolvedValue({
      data: {
        ...artistData,
        albums: [],
        group_albums: [
          { group: { id: 5, name: 'Crazy Horse' }, albums: [album(10, 'Zuma', '1975')] },
        ],
      },
    });

    renderArtist();
    await screen.findByText('Test Artist');

    await userEvent.click(screen.getByText('With Crazy Horse'));

    await waitFor(() => expect(apiService.getArtist).toHaveBeenCalledWith('5'));
  });

  test('renders no group section when group_albums is empty', async () => {
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [] } });

    renderArtist();
    await screen.findByText('Test Artist');

    expect(screen.queryByText(/^With /)).not.toBeInTheDocument();
  });

  test('does not render the old plain-text "Member of" list', async () => {
    apiService.getArtist.mockResolvedValue({
      data: {
        ...artistData,
        albums: [],
        group_albums: [
          { group: { id: 5, name: 'Crazy Horse' }, albums: [album(10, 'Zuma', '1975')] },
        ],
      },
    });

    renderArtist();
    await screen.findByText('Test Artist');

    expect(screen.queryByText(/Member of:/)).not.toBeInTheDocument();
  });
});

describe('Artist page — Performances section', () => {
  test('renders a Performances section from the performances field', async () => {
    apiService.getArtist.mockResolvedValue({
      data: {
        ...artistData,
        albums: [],
        performances: [{ ...album(20, 'Symphony No. 9', '1824'), artist: { id: 99, name: 'Berlin Philharmonic' } }],
      },
    });

    renderArtist();
    await screen.findByText('Test Artist');

    expect(screen.getByText('Performances')).toBeInTheDocument();
    expect(screen.getByText('Symphony No. 9')).toBeInTheDocument();
    expect(screen.getByText('Berlin Philharmonic')).toBeInTheDocument();
  });

  test('renders no Performances section when performances is empty', async () => {
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [] } });

    renderArtist();
    await screen.findByText('Test Artist');

    expect(screen.queryByText('Performances')).not.toBeInTheDocument();
  });
});

describe('Artist page — header context menu', () => {
  beforeEach(() => {
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [] } });
  });

  test('right-clicking the header shows Favorite', async () => {
    renderArtist();
    await screen.findByText('Test Artist');

    fireEvent.contextMenu(screen.getByText('Test Artist').closest('.media-page-header'));

    expect(screen.getByText('☆ Add to Favorites')).toBeInTheDocument();
  });

  test('does not open the menu backdrop at all when logged out and there is no musicbrainz_id (nothing in it would show)', async () => {
    useAuthStore.setState({ isAdmin: false, isAuthenticated: false });
    renderArtist();
    await screen.findByText('Test Artist');

    fireEvent.contextMenu(screen.getByText('Test Artist').closest('.media-page-header'));

    expect(screen.queryByTestId('artist-header-menu-backdrop')).not.toBeInTheDocument();
  });

  test('still opens when logged out if the artist has a musicbrainz_id (Overtone needs no account)', async () => {
    useAuthStore.setState({ isAdmin: false, isAuthenticated: false });
    apiService.getArtist.mockResolvedValue({
      data: { ...artistData, artist: { ...artistData.artist, musicbrainz_id: 'abc-123' }, albums: [] },
    });
    renderArtist();
    await screen.findByText('Test Artist');

    fireEvent.contextMenu(screen.getByText('Test Artist').closest('.media-page-header'));

    expect(screen.getByTestId('artist-header-menu-backdrop')).toBeInTheDocument();
    expect(screen.getByText('🔍 Overtone')).toBeInTheDocument();
    expect(screen.queryByText(/Favorites/)).not.toBeInTheDocument();
    expect(screen.queryByText('📤 Share')).not.toBeInTheDocument();
  });

  test('Edit shows only for admins', async () => {
    useAuthStore.setState({ isAdmin: true, isAuthenticated: true });
    renderArtist();
    await screen.findByText('Test Artist');

    fireEvent.contextMenu(screen.getByText('Test Artist').closest('.media-page-header'));

    expect(screen.getByText('✎ Edit')).toBeInTheDocument();
    expect(screen.getByText('✎ Edit').parentElement.lastElementChild).toBe(screen.getByText('✎ Edit'));
  });

  test('Edit is absent for a non-admin', async () => {
    renderArtist();
    await screen.findByText('Test Artist');

    fireEvent.contextMenu(screen.getByText('Test Artist').closest('.media-page-header'));

    expect(screen.queryByText('✎ Edit')).not.toBeInTheDocument();
  });

  test('Share shows only when authenticated', async () => {
    renderArtist();
    await screen.findByText('Test Artist');

    fireEvent.contextMenu(screen.getByText('Test Artist').closest('.media-page-header'));

    expect(screen.getByText('📤 Share')).toBeInTheDocument();
  });
});

describe('Artist page — Shuffle All', () => {
  test('shows no Play button when the artist has no albums or singles', async () => {
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [], singles: [] } });
    renderArtist();
    await screen.findByText('Test Artist');
    expect(screen.queryByRole('button', { name: 'Play' })).not.toBeInTheDocument();
  });

  test('shows a Play button that fetches a random batch of the artist\'s tracks when the artist has albums', async () => {
    apiService.getArtist.mockResolvedValue({
      data: { ...artistData, albums: [album(1, 'Album One', '2000')] },
    });
    apiService.getRandomScopeTracks.mockResolvedValue({
      data: { tracks: [{ id: 100, title: 'Random Track', url: '/stream/100' }] },
    });
    renderArtist();
    await screen.findByText('Test Artist');

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));

    await waitFor(() => {
      expect(apiService.getRandomScopeTracks).toHaveBeenCalledWith('artist', artistData.artist.id);
      expect(usePlayerStore.getState().addTracks).toHaveBeenCalledWith(
        [{ id: 100, title: 'Random Track', url: '/stream/100' }],
        false,
        { flashActivity: true, playImmediately: true }
      );
      expect(usePlayerStore.getState().setQueueSource).toHaveBeenCalledWith({ type: 'artist', id: artistData.artist.id });
    });
  });

  test('Play Top Songs is hidden when the artist has no popular tracks', async () => {
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [album(1, 'Album One', '2000')], has_popular_tracks: false } });
    renderArtist();
    await screen.findByText('Test Artist');
    await userEvent.click(screen.getByRole('button', { name: 'More options' }));
    expect(screen.queryByText(/Play Top Songs/)).not.toBeInTheDocument();
  });

  test('Play Top Songs plays the artist\'s popular tracks like Play, without tagging an artist queue source', async () => {
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [album(1, 'Album One', '2000')], has_popular_tracks: true } });
    apiService.getRandomScopeTracks.mockClear();
    apiService.getTopArtistTracks.mockResolvedValue({ data: { tracks: [{ id: 7, title: 'Hit', url: '/stream/7' }] } });
    renderArtist();
    await screen.findByText('Test Artist');
    await userEvent.click(screen.getByRole('button', { name: 'More options' }));
    await userEvent.click(screen.getByText(/Play Top Songs/));

    await waitFor(() => {
      expect(apiService.getTopArtistTracks).toHaveBeenCalledWith(artistData.artist.id);
      expect(usePlayerStore.getState().addTracks).toHaveBeenCalledWith(
        [{ id: 7, title: 'Hit', url: '/stream/7' }],
        false,
        { flashActivity: true, playImmediately: true }
      );
    });
    expect(usePlayerStore.getState().setQueueSource).not.toHaveBeenCalled();
    expect(apiService.getRandomScopeTracks).not.toHaveBeenCalled();
  });

  test('shows a Play button when the artist has singles but no albums', async () => {
    const single = { id: 5, title: 'A Single', url: '/stream/5', artist: { id: 1, name: 'Test Artist' }, album: { id: 9, title: 'Singles' } };
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [], singles: [single] } });
    renderArtist();
    // The single's row subtitle names the artist too, hence findAll.
    await screen.findAllByText('Test Artist');
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
  });

  test('singles render with the row layout and no position numbers', async () => {
    const single = { id: 5, title: 'A Single', url: '/stream/5', artist: { id: 1, name: 'Test Artist' }, album: { id: 9, title: 'Singles' } };
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [], singles: [single] } });
    const { container } = renderArtist();
    await screen.findByText(/A Single/);
    expect(container.querySelector('.track-row')).toBeInTheDocument();
    expect(screen.queryByText(/01\./)).not.toBeInTheDocument();
  });
});

describe('Artist page — Spotify albums (#72)', () => {
  const local = (id, title, release_year) => ({ id, title, release_year, artist: { id: 1, name: 'Test Artist' } });

  afterEach(() => { spotifyEligible.value = false; });

  test('eligible: Spotify albums appear in year order among local albums, after local albums render', async () => {
    spotifyEligible.value = true;
    let resolveSpotify;
    apiService.getSpotifyArtistAlbums.mockReturnValue(new Promise((r) => { resolveSpotify = r; }));
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [local(1, 'Fearless', '2008'), local(2, 'Undated', null)] } });

    renderArtist();
    await screen.findByText('Fearless');
    expect(screen.queryByText('Lover')).toBeNull();

    resolveSpotify({ data: { configured: true, albums: [
      { id: 'lov', name: 'Lover', releaseYear: '2019', imageUrl: null },
      { id: 'red', name: 'Red', releaseYear: '2012', imageUrl: null },
    ] } });
    await screen.findByText('Lover');

    const titles = [...document.querySelectorAll('.artist-grid .artist-card h3, .artist-grid .result-row-title')]
      .map((el) => el.textContent);
    expect(titles.slice(0, 4)).toEqual(['Lover', 'Red', 'Fearless', 'Undated']);
    expect(document.querySelectorAll('.spotify-album-marker')).toHaveLength(2);
    expect(apiService.getSpotifyArtistAlbums).toHaveBeenCalledWith(1);
  });

  test('ineligible: no Spotify request and the grid is unchanged', async () => {
    apiService.getSpotifyArtistAlbums.mockClear();
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [local(1, 'Fearless', '2008')] } });

    renderArtist();
    await screen.findByText('Fearless');
    expect(apiService.getSpotifyArtistAlbums).not.toHaveBeenCalled();
    expect(document.querySelectorAll('.spotify-album-marker')).toHaveLength(0);
  });

  test('eligible but header Spotify pill off: no Spotify request', async () => {
    spotifyEligible.value = true;
    useSpotifyVisibilityStore.setState({ show: false });
    apiService.getSpotifyArtistAlbums.mockClear();
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [local(1, 'Fearless', '2008')] } });
    try {
      renderArtist();
      await screen.findByText('Fearless');
      expect(apiService.getSpotifyArtistAlbums).not.toHaveBeenCalled();
      expect(screen.queryByText('Appears on Spotify')).toBeNull();
    } finally {
      useSpotifyVisibilityStore.setState({ show: true });
    }
  });
});

describe('Artist page — not on Spotify (#72)', () => {
  const guest = {
    uri: 'spotify:track:g1', id: 'g1', name: 'Flower In A Hurricane',
    artists: [{ id: 'jt', name: 'Justice' }, { id: 'kg', name: 'Test Artist' }],
    album: { id: 'r1', name: 'Flower In A Hurricane', imageUrl: null },
    durationMs: 238000, explicit: false, externalUrl: 'https://open.spotify.com/track/g1',
  };
  const spotifyReturns = (data) => apiService.getSpotifyArtistAlbums.mockResolvedValue({ data: { configured: true, albums: [], ...data } });

  beforeEach(() => {
    spotifyEligible.value = true;
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [] } });
  });
  afterEach(() => { spotifyEligible.value = false; });

  test('says the artist\'s own releases aren\'t on Spotify and lists the tracks they guest on', async () => {
    spotifyReturns({ hasOwnReleases: false, guestTracks: [guest] });
    const { container } = renderArtist();
    expect(await screen.findByText("Test Artist's own releases aren't on Spotify.")).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Appears on Spotify' })).toBeInTheDocument();
    expect(screen.getAllByText(/Flower In A Hurricane/).length).toBeGreaterThan(0);
    expect(container.querySelector('.track-row-spotify')).toBeInTheDocument();
  });

  test('with no guest tracks, shows only the note', async () => {
    spotifyReturns({ hasOwnReleases: false, guestTracks: [] });
    renderArtist();
    await screen.findByText("Test Artist's own releases aren't on Spotify.");
    expect(screen.queryByRole('heading', { name: 'Appears on Spotify' })).toBeNull();
  });

  test('no note when Spotify has the artist\'s releases, or couldn\'t find the artist', async () => {
    for (const hasOwnReleases of [true, null]) {
      spotifyReturns({ hasOwnReleases, guestTracks: [guest] });
      const { unmount } = renderArtist();
      await waitFor(() => expect(apiService.getSpotifyArtistAlbums).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 0));
      expect(screen.queryByText(/aren't on Spotify/)).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Appears on Spotify' })).toBeNull();
      unmount();
    }
  });

  test('ineligible sessions see neither', async () => {
    spotifyEligible.value = false;
    spotifyReturns({ hasOwnReleases: false, guestTracks: [guest] });
    renderArtist();
    await screen.findByText('Test Artist');
    expect(screen.queryByText(/aren't on Spotify/)).toBeNull();
  });
});

describe('Artist page — Wikipedia summary retry', () => {
  test('shows the summary fetched again when the artist response came back without one', async () => {
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, summary: null, albums: [] } });
    apiService.getArtistSummary.mockResolvedValue({
      data: { summary: { summary: 'Test Artist is a band.', url: 'https://en.wikipedia.org/wiki/Test_Artist' } },
    });
    renderArtist();

    expect(await screen.findByText(/Test Artist is a band\./)).toBeInTheDocument();
    expect(apiService.getArtistSummary).toHaveBeenCalledWith('1');
  });
});

describe('Artist page — album sort', () => {
  const album = (id, title, release_year, added_order) => ({ id, title, release_year, added_order, artist: { id: 1, name: 'Test Artist' } });
  const titles = () => [...document.querySelectorAll('.artist-grid .artist-card h3, .artist-grid .result-row-title')].map((el) => el.textContent);

  beforeEach(() => {
    localStorage.removeItem('artist-album-sort');
    useArtistAlbumSortStore.setState({ sort: 'release' });
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [
      album(1, 'Newest Release', '2020', 3),
      album(2, 'Middle Release', '2010', 9),
      album(3, 'Undated', null, 5),
    ] } });
  });

  test('defaults to release order with the year divider', async () => {
    renderArtist();
    await screen.findByText('Newest Release');
    expect(titles().slice(0, 3)).toEqual(['Newest Release', 'Middle Release', 'Undated']);
    expect(document.querySelector('.album-year-divider')).not.toBeNull();
  });

  test('Recently added orders by added_order and drops the year divider', async () => {
    renderArtist();
    await screen.findByText('Newest Release');
    fireEvent.click(screen.getByRole('button', { name: 'Recently added' }));
    expect(titles().slice(0, 3)).toEqual(['Middle Release', 'Undated', 'Newest Release']);
    expect(document.querySelector('.album-year-divider')).toBeNull();
    expect(localStorage.getItem('artist-album-sort')).toBe('added');
  });
});

describe('Artist page — aliases', () => {
  const aliasList = [{ id: 5, name: 'Johnny' }, { id: 6, name: 'John C' }];

  test('redirects an alias to its main with ?from', async () => {
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [], alias_of: { id: 9, name: 'Main' }, aliases: [] } });
    renderArtist('/artist/1');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/artist/9?from=1'));
  });

  const idAware = () => {
    const aliasResponse = { ...artistData, artist: { id: 1, name: 'Johnny' }, albums: [], alias_of: { id: 9, name: 'Main' }, aliases: [] };
    const mainResponse = { ...artistData, artist: { id: 9, name: 'Main' }, albums: [], alias_of: null, aliases: [{ id: 1, name: 'Johnny' }] };
    apiService.getArtist.mockImplementation((id) => Promise.resolve({ data: String(id) === '1' ? aliasResponse : mainResponse }));
  };

  test('redirect lands on main exactly once and shows the Redirected-from note', async () => {
    idAware();
    renderArtist('/artist/1');
    await screen.findByText(/Redirected from/);
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/artist\/9\?from=1$/);
  });

  test('clicking "Alias of Main →" from ?redirect=no lands on /artist/9 without from', async () => {
    idAware();
    renderArtist('/artist/1?redirect=no');
    await userEvent.click(await screen.findByRole('link', { name: 'Alias of Main →' }));
    await screen.findByRole('heading', { name: 'Main' });
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/artist\/9$/);
  });

  test('shows the error page when navigating from a loaded artist to one that fails', async () => {
    apiService.getArtist.mockImplementation((id) =>
      String(id) === '1' ? Promise.resolve({ data: { ...artistData, albums: [] } }) : Promise.reject(new Error('nope')));
    render(
      <MemoryRouter initialEntries={['/artist/1']}>
        <Link to="/artist/2">go</Link>
        <Routes>
          <Route path="/artist/:id" element={<Artist />} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findByRole('heading', { name: 'Test Artist' });
    await userEvent.click(screen.getByRole('link', { name: 'go' }));
    expect(await screen.findByText('Failed to load artist')).toBeInTheDocument();
  });

  test('?redirect=no shows the alias page with "Alias of Main →"', async () => {
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [], alias_of: { id: 9, name: 'Main' }, aliases: [] } });
    renderArtist('/artist/1?redirect=no');
    const link = await screen.findByRole('link', { name: 'Alias of Main →' });
    expect(link).toHaveAttribute('href', '/artist/9');
    expect(screen.getByTestId('location')).toHaveTextContent('/artist/1?redirect=no');
  });

  test('shows "(Redirected from Johnny)" when ?from matches an alias', async () => {
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [], alias_of: null, aliases: aliasList } });
    renderArtist('/artist/1?from=5');
    await screen.findByText(/Redirected from/);
    const links = screen.getAllByRole('link', { name: 'Johnny' });
    expect(links.some((l) => l.getAttribute('href') === '/artist/5?redirect=no')).toBe(true);
  });

  test("ignores ?from that isn't one of aliases", async () => {
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [], alias_of: null, aliases: aliasList } });
    renderArtist('/artist/1?from=99');
    await screen.findByText('Test Artist');
    expect(screen.queryByText(/Redirected from/)).not.toBeInTheDocument();
  });

  test('lists "Also recorded as:" with alias links', async () => {
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [], alias_of: null, aliases: aliasList } });
    renderArtist();
    await screen.findByText(/Also recorded as:/);
    expect(screen.getByRole('link', { name: 'John C' })).toHaveAttribute('href', '/artist/6?redirect=no');
    expect(screen.queryByRole('link', { name: 'Edit John C' })).not.toBeInTheDocument();
  });

  test('admins get no edit link per alias', async () => {
    useAuthStore.setState({ isAdmin: true, isAuthenticated: true });
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [], alias_of: null, aliases: aliasList } });
    renderArtist();
    await screen.findByRole('link', { name: 'Johnny' });
    expect(screen.queryByRole('link', { name: 'Edit Johnny' })).not.toBeInTheDocument();
    expect(screen.queryByText('edit')).not.toBeInTheDocument();
  });

  test('labels alias albums "as <alias name>"', async () => {
    apiService.getArtist.mockResolvedValue({
      data: {
        ...artistData,
        alias_of: null,
        aliases: aliasList,
        albums: [album(10, 'Own Album', 2000), { ...album(11, 'Old Album', 1980), artist: { id: 5, name: 'Johnny' } }],
      },
    });
    renderArtist();
    await screen.findByText('Old Album');
    expect(screen.getAllByText('as Johnny')).toHaveLength(1);
    expect(screen.queryByText(/^as Test Artist/)).not.toBeInTheDocument();
  });

  test('renders for a zero-padded route id like /artist/007', async () => {
    apiService.getArtist.mockResolvedValue({
      data: { ...artistData, artist: { ...artistData.artist, id: 7 }, albums: [album(10, 'Own Album', 2000)] },
    });
    renderArtist('/artist/007');
    expect(await screen.findByText('Own Album')).toBeInTheDocument();
  });

  test('renders without alias_of/aliases fields', async () => {
    apiService.getArtist.mockResolvedValue({ data: { ...artistData, albums: [album(10, 'Own Album', 2000)] } });
    renderArtist();
    expect(await screen.findByText('Own Album')).toBeInTheDocument();
  });
});

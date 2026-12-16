import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import AdminTracks from './AdminTracks';
import { apiService } from '../services/api';

vi.mock('../services/api', () => ({
  apiService: {
    getAdminTracks: vi.fn(),
    previewTracksMusicbrainz: vi.fn(),
    applyTracksMusicbrainz: vi.fn(),
    bulkSetTracks: vi.fn(),
    searchAdminArtists: vi.fn(),
    search: vi.fn(),
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const track = (id, over = {}) => ({
  id, title: `Song ${id}`, track_number: String(id), artist_id: 161, artist_name: 'Various Artists',
  album_id: 9, album_title: 'Compilation', has_mbid: true, ...over,
});
const listResponse = (tracks, extra = {}) => ({
  data: { tracks, pagination: { page: 1, limit: 50, total: tracks.length, totalPages: 1, ...extra } },
});

const renderPage = () => render(<MemoryRouter><AdminTracks /></MemoryRouter>);
const lastListCall = () => apiService.getAdminTracks.mock.calls.at(-1)[0];

beforeEach(() => {
  vi.clearAllMocks();
  apiService.getAdminTracks.mockResolvedValue(listResponse([track(1), track(2, { title: '', has_mbid: false }), track(3)]));
});

describe('AdminTracks list', () => {
  test('renders rows with title, artist, album, number and MBID', async () => {
    renderPage();
    await screen.findByText('Song 1');
    expect(screen.getAllByText('Various Artists')).toHaveLength(3);
    expect(screen.getByText('(no title)')).toBeInTheDocument();
    expect(screen.getAllByText('Yes')).toHaveLength(2);
    expect(screen.getAllByText('No')).toHaveLength(1);
  });

  test('sends filter params and resets to page 1', async () => {
    renderPage();
    await screen.findByText('Song 1');
    expect(lastListCall()).toMatchObject({ page: 1, hasMbid: 'any', various: false });

    await userEvent.click(screen.getByLabelText('Artist is Various'));
    await waitFor(() => expect(lastListCall().various).toBe(true));
    await userEvent.selectOptions(screen.getByRole('combobox'), 'true');
    await waitFor(() => expect(lastListCall().hasMbid).toBe('true'));
    await userEvent.click(screen.getByLabelText('Missing title'));
    await userEvent.click(screen.getByLabelText('Missing artist'));
    await userEvent.type(screen.getByLabelText('Search tracks'), 'abbey');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(lastListCall()).toMatchObject({
      q: 'abbey', missingTitle: true, missingArtist: true, various: true, hasMbid: 'true', page: 1,
    }));
  });

  test('select-all selects every row on the page', async () => {
    renderPage();
    await screen.findByText('Song 1');
    await userEvent.click(screen.getByLabelText('Select all on this page'));
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Select all on this page'));
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
  });
});

describe('AdminTracks selection', () => {
  test('changing a filter clears the selection', async () => {
    renderPage();
    await screen.findByText('Song 1');
    await userEvent.click(screen.getByLabelText('Select all on this page'));
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Missing title'));
    await waitFor(() => expect(screen.queryByText(/selected/)).not.toBeInTheDocument());
  });
});

describe('AdminTracks refresh from MusicBrainz', () => {
  const previewData = {
    items: [
      {
        trackId: 1,
        current: { title: 'Song 1', trackNumber: '1', artist: { id: 161, name: 'Various Artists' } },
        proposed: { title: 'Song One', trackNumber: 4, artist: { name: 'Real Band', mbid: 'gid-1', libraryArtistId: 50 } },
      },
      {
        trackId: 3,
        current: { title: 'Song 3', trackNumber: '3', artist: { id: 161, name: 'Various Artists' } },
        proposed: { title: 'Song 3', trackNumber: null, artist: { name: 'New Band', mbid: 'gid-3', libraryArtistId: null } },
      },
    ],
    skipped: [{ trackId: 2, reason: 'No MusicBrainz recording ID' }],
  };

  const openPreview = async () => {
    apiService.previewTracksMusicbrainz.mockResolvedValue({ data: previewData });
    renderPage();
    await screen.findByText('Song 1');
    await userEvent.click(screen.getByLabelText('Select all on this page'));
    await userEvent.click(screen.getByRole('button', { name: 'Refresh from MusicBrainz' }));
    await screen.findByText('MusicBrainz refresh preview');
  };

  test('previews selected ids, shows proposals and skipped reasons', async () => {
    await openPreview();
    expect(apiService.previewTracksMusicbrainz).toHaveBeenCalledWith([1, 2, 3]);
    expect(screen.getByText('Song One')).toBeInTheDocument();
    expect(screen.getByText('Real Band')).toBeInTheDocument();
    expect(screen.getByText('(new artist)')).toBeInTheDocument();
    expect(screen.getByText('Track 2: No MusicBrainz recording ID')).toBeInTheDocument();
    expect(screen.getByLabelText('Apply track 1')).toBeChecked();
    expect(apiService.applyTracksMusicbrainz).not.toHaveBeenCalled();
  });

  test('apply sends only checked rows and only changed fields', async () => {
    apiService.applyTracksMusicbrainz.mockResolvedValue({ data: { updated: [{ trackId: 3 }], createdArtists: [{ id: 9, name: 'New Band' }] } });
    await openPreview();
    await userEvent.click(screen.getByLabelText('Apply track 1')); // uncheck
    await userEvent.click(screen.getByRole('button', { name: 'Apply 1 change' }));
    await waitFor(() => expect(apiService.applyTracksMusicbrainz).toHaveBeenCalledWith([
      { trackId: 3, artist: { name: 'New Band', mbid: 'gid-3' } },
    ]));
    // the page reloads the list afterwards
    await waitFor(() => expect(apiService.getAdminTracks.mock.calls.length).toBeGreaterThan(1));
  });

  test('omits unchanged fields for a checked row', async () => {
    apiService.applyTracksMusicbrainz.mockResolvedValue({ data: { updated: [], createdArtists: [] } });
    await openPreview();
    await userEvent.click(screen.getByRole('button', { name: 'Apply 2 changes' }));
    await waitFor(() => expect(apiService.applyTracksMusicbrainz).toHaveBeenCalledWith([
      { trackId: 1, title: 'Song One', trackNumber: 4, artist: { name: 'Real Band', mbid: 'gid-1' } },
      { trackId: 3, artist: { name: 'New Band', mbid: 'gid-3' } },
    ]));
  });
});

describe('AdminTracks bulk edit', () => {
  test('shows a confirm step with the count before updating the artist', async () => {
    apiService.searchAdminArtists.mockResolvedValue({ data: [{ id: 50, name: 'Real Band' }] });
    apiService.bulkSetTracks.mockResolvedValue({ data: { updated: 2 } });
    renderPage();
    await screen.findByText('Song 1');
    await userEvent.click(screen.getByLabelText('Select track 1'));
    await userEvent.click(screen.getByLabelText('Select track 3'));
    await userEvent.click(screen.getByRole('button', { name: 'Set artist…' }));

    await userEvent.type(screen.getByPlaceholderText('Search for an artist…'), 'real');
    await userEvent.click(within(screen.getByPlaceholderText('Search for an artist…').closest('form')).getByRole('button'));
    await userEvent.click(await screen.findByText('Real Band'));

    expect(screen.getByText(/2 tracks/, { selector: 'strong' })).toBeInTheDocument();
    expect(apiService.bulkSetTracks).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm: update 2 tracks' }));
    await waitFor(() => expect(apiService.bulkSetTracks).toHaveBeenCalledWith([1, 3], { artistId: 50 }));
  });

  test('sets the album on selected tracks', async () => {
    apiService.search.mockResolvedValue({ data: { results: [{ type: 'album', data: { id: 77, title: 'Real Album', artist: { name: 'Real Band' } } }] } });
    apiService.bulkSetTracks.mockResolvedValue({ data: { updated: 1 } });
    renderPage();
    await screen.findByText('Song 1');
    await userEvent.click(screen.getByLabelText('Select track 2'));
    await userEvent.click(screen.getByRole('button', { name: 'Set album…' }));
    await userEvent.type(screen.getByPlaceholderText('Search for an album…'), 'real');
    const form = screen.getByPlaceholderText('Search for an album…').closest('form');
    await userEvent.click(within(form).getByRole('button'));
    await userEvent.click(await screen.findByText('Real Album'));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm: update 1 track' }));
    await waitFor(() => expect(apiService.bulkSetTracks).toHaveBeenCalledWith([2], { albumId: 77 }));
  });
});

import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Recent from './Recent';
import { apiService } from '../services/api';
import { useProfileFilterStore } from '../stores/profileFilterStore';

vi.mock('../services/api', () => ({
  apiService: {
    getNewestAlbums: vi.fn(),
    getImageUrl: vi.fn(() => ''),
  },
}));

const albums = (start, n) => Array.from({ length: n }, (_, i) => ({
  id: start + i, title: `Album ${start + i}`, image_path: null, artist: { id: 1, name: 'Artist' },
}));

const renderRecent = () => render(<MemoryRouter><Recent /></MemoryRouter>);

beforeEach(() => {
  apiService.getNewestAlbums.mockReset();
  useProfileFilterStore.setState({ activeProfileId: null });
});

test('shows the first page and loads more on demand', async () => {
  apiService.getNewestAlbums.mockResolvedValueOnce({ data: albums(1, 60) }).mockResolvedValueOnce({ data: albums(61, 5) });
  renderRecent();

  expect(await screen.findByText('Album 1')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Recently added' })).toBeInTheDocument();
  expect(screen.getAllByText(/^Album \d+$/)).toHaveLength(60);
  expect(apiService.getNewestAlbums).toHaveBeenCalledWith(60, 0, null);

  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  expect(await screen.findByText('Album 65')).toBeInTheDocument();
  expect(apiService.getNewestAlbums).toHaveBeenLastCalledWith(60, 60, null);
  expect(screen.getAllByText(/^Album \d+$/)).toHaveLength(65);
  expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
});

test('a short first page has no Load more', async () => {
  apiService.getNewestAlbums.mockResolvedValue({ data: albums(1, 3) });
  renderRecent();
  await screen.findByText('Album 3');
  expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
});

test('empty list says so', async () => {
  apiService.getNewestAlbums.mockResolvedValue({ data: [] });
  renderRecent();
  expect(await screen.findByText('Nothing added yet.')).toBeInTheDocument();
});

test('a failed load offers Retry', async () => {
  apiService.getNewestAlbums.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({ data: albums(1, 2) });
  renderRecent();
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('Album 2')).toBeInTheDocument();
});

test('refetches from the start with the active profile filter', async () => {
  apiService.getNewestAlbums.mockResolvedValue({ data: albums(1, 2) });
  renderRecent();
  await screen.findByText('Album 1');

  apiService.getNewestAlbums.mockResolvedValue({ data: albums(100, 1) });
  act(() => { useProfileFilterStore.setState({ activeProfileId: 7 }); });

  expect(await screen.findByText('Album 100')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText('Album 1')).toBeNull());
  expect(apiService.getNewestAlbums).toHaveBeenLastCalledWith(60, 0, 7);
});

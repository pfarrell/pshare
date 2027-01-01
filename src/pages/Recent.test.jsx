import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Recent from './Recent';
import { apiService } from '../services/api';
import { useProfileFilterStore } from '../stores/profileFilterStore';
import { useRecentKindStore } from '../stores/recentKindStore';

vi.mock('../services/api', () => ({
  apiService: {
    getNewestAlbums: vi.fn(),
    getRecentAlbums: vi.fn(),
    getImageUrl: vi.fn(() => ''),
  },
}));

const albums = (start, n) => Array.from({ length: n }, (_, i) => ({
  id: start + i, title: `Album ${start + i}`, image_path: null, artist: { id: 1, name: 'Artist' },
}));

const renderRecent = () => render(<MemoryRouter><Recent /></MemoryRouter>);
const titles = () => screen.queryAllByText(/^Album \d+$/).map((el) => el.textContent);
const uploads = () => screen.getByRole('button', { name: 'Recent uploads' });
const plays = () => screen.getByRole('button', { name: 'Recent plays' });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

const KINDS = [
  {
    kind: 'uploads',
    fetch: () => apiService.getNewestAlbums,
    args: (offset, profileId) => [60, offset, profileId],
    empty: 'Nothing added yet.',
  },
  {
    kind: 'plays',
    fetch: () => apiService.getRecentAlbums,
    args: (offset, profileId) => [60, profileId, offset],
    empty: 'Nothing played yet.',
  },
];

beforeEach(() => {
  apiService.getNewestAlbums.mockReset();
  apiService.getRecentAlbums.mockReset();
  localStorage.clear();
  useProfileFilterStore.setState({ activeProfileId: null });
  useRecentKindStore.setState({ kind: 'uploads' });
});

describe.each(KINDS)('Recent $kind', ({ kind, fetch, args, empty }) => {
  beforeEach(() => useRecentKindStore.setState({ kind }));

  test('shows the first page and loads more while full pages come back', async () => {
    fetch()
      .mockResolvedValueOnce({ data: albums(1, 60) })
      .mockResolvedValueOnce({ data: albums(61, 60) })
      .mockResolvedValueOnce({ data: albums(121, 5) });
    renderRecent();

    expect(await screen.findByText('Album 1')).toBeInTheDocument();
    expect(titles()).toHaveLength(60);
    expect(fetch()).toHaveBeenCalledWith(...args(0, null));

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Album 120')).toBeInTheDocument();
    expect(fetch()).toHaveBeenLastCalledWith(...args(60, null));

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Album 125')).toBeInTheDocument();
    expect(fetch()).toHaveBeenLastCalledWith(...args(120, null));
    expect(titles()).toHaveLength(125);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  // Something new at the top of the list pushes albums already shown onto the
  // next page.
  test('never lists an album twice, and still moves past repeated pages', async () => {
    fetch()
      .mockResolvedValueOnce({ data: albums(1, 60) })
      .mockResolvedValueOnce({ data: albums(1, 60) })
      .mockResolvedValueOnce({ data: albums(60, 2) });
    renderRecent();
    await screen.findByText('Album 1');

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Load more' })).toBeEnabled());
    expect(titles()).toHaveLength(60);

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Album 61')).toBeInTheDocument();
    expect(fetch()).toHaveBeenLastCalledWith(...args(120, null));
    expect(titles()).toHaveLength(61);
  });

  test('keeps the toggle while loading, after a failure and when empty', async () => {
    const first = deferred();
    fetch().mockReturnValueOnce(first.promise).mockResolvedValueOnce({ data: [] });
    renderRecent();

    expect(screen.getByText('Loading recent albums...')).toBeInTheDocument();
    expect(uploads()).toBeEnabled();
    expect(plays()).toBeEnabled();

    await act(async () => { first.reject(new Error('boom')); });
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(uploads()).toBeEnabled();
    expect(plays()).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(empty)).toBeInTheDocument();
    expect(uploads()).toBeEnabled();
    expect(plays()).toBeEnabled();
  });

  test('a failed Load more keeps the list and can be tried again', async () => {
    fetch()
      .mockResolvedValueOnce({ data: albums(1, 60) })
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ data: albums(61, 1) });
    renderRecent();
    await screen.findByText('Album 1');

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Failed to load recent albums')).toBeInTheDocument();
    expect(titles()).toHaveLength(60);

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Album 61')).toBeInTheDocument();
    expect(fetch()).toHaveBeenLastCalledWith(...args(60, null));
  });

  test('refetches from the start with the active profile filter', async () => {
    fetch().mockResolvedValue({ data: albums(1, 2) });
    renderRecent();
    await screen.findByText('Album 1');

    fetch().mockResolvedValue({ data: albums(100, 1) });
    act(() => { useProfileFilterStore.setState({ activeProfileId: 7 }); });

    expect(await screen.findByText('Album 100')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Album 1')).toBeNull());
    expect(fetch()).toHaveBeenLastCalledWith(...args(0, 7));
  });
});

test('has a labelled toggle instead of a title, on uploads by default', async () => {
  apiService.getNewestAlbums.mockResolvedValue({ data: albums(1, 2) });
  renderRecent();
  await screen.findByText('Album 1');

  expect(screen.queryByRole('heading', { name: 'Recently added' })).toBeNull();
  expect(screen.getByRole('group', { name: 'Recent view' })).toBeInTheDocument();
  expect(uploads()).toHaveAttribute('aria-pressed', 'true');
  expect(plays()).toHaveAttribute('aria-pressed', 'false');
  expect(apiService.getRecentAlbums).not.toHaveBeenCalled();
});

test('switches both ways, starting each list from the top, and remembers the choice', async () => {
  apiService.getNewestAlbums
    .mockResolvedValueOnce({ data: albums(1, 60) })
    .mockResolvedValueOnce({ data: albums(61, 1) })
    .mockResolvedValueOnce({ data: albums(1, 2) });
  apiService.getRecentAlbums.mockResolvedValue({ data: albums(200, 2) });
  renderRecent();
  await screen.findByText('Album 1');
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  await screen.findByText('Album 61');

  fireEvent.click(plays());
  expect(await screen.findByText('Album 201')).toBeInTheDocument();
  expect(titles()).toEqual(['Album 200', 'Album 201']);
  expect(apiService.getRecentAlbums).toHaveBeenLastCalledWith(60, null, 0);
  expect(plays()).toHaveAttribute('aria-pressed', 'true');
  expect(uploads()).toHaveAttribute('aria-pressed', 'false');
  expect(localStorage.getItem('recent-kind')).toBe('plays');

  fireEvent.click(uploads());
  expect(await screen.findByText('Album 2')).toBeInTheDocument();
  expect(titles()).toEqual(['Album 1', 'Album 2']);
  expect(apiService.getNewestAlbums).toHaveBeenLastCalledWith(60, 0, null);
  expect(localStorage.getItem('recent-kind')).toBe('uploads');
});

test('a late answer for the other choice never appears', async () => {
  const lateUploads = deferred();
  const latePlays = deferred();
  apiService.getNewestAlbums.mockReturnValueOnce(lateUploads.promise).mockResolvedValue({ data: albums(1, 1) });
  apiService.getRecentAlbums.mockReturnValueOnce(latePlays.promise);
  renderRecent();

  fireEvent.click(plays());
  await act(async () => { lateUploads.resolve({ data: albums(500, 60) }); });
  expect(titles()).toEqual([]);
  expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  expect(screen.getByText('Loading recent albums...')).toBeInTheDocument();

  fireEvent.click(uploads());
  await screen.findByText('Album 1');
  await act(async () => { latePlays.resolve({ data: albums(600, 60) }); });
  expect(titles()).toEqual(['Album 1']);
  expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
});

describe('the remembered choice', () => {
  const freshKind = async () => {
    vi.resetModules();
    const { useRecentKindStore: fresh } = await import('../stores/recentKindStore');
    return fresh.getState().kind;
  };

  test.each([
    [null, 'uploads'],
    ['plays', 'plays'],
    ['uploads', 'uploads'],
    ['junk', 'uploads'],
  ])('stored %s opens on %s', async (stored, kind) => {
    if (stored) localStorage.setItem('recent-kind', stored);
    expect(await freshKind()).toBe(kind);
  });
});

import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import Collections from './Collections';
import { apiService } from '../services/api';
import { useViewModeStore } from '../stores/viewModeStore';
import { useCollectionsFilterStore } from '../stores/collectionsFilterStore';

vi.mock('../services/api', () => ({
  apiService: {
    getCollections: vi.fn(),
    getImageUrl: (path) => `http://example.com/${path}`,
  },
}));

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, useNavigate: vi.fn() };
});

const renderCollections = () =>
  render(
    <MemoryRouter>
      <Collections />
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  useNavigate.mockReturnValue(vi.fn());
  localStorage.clear();
  useCollectionsFilterStore.setState({ filter: 'all' });
});

describe('Collections page — desktop grid', () => {
  test('clicking a collection\'s cover image navigates to it, not a zoom modal', async () => {
    const navigate = vi.fn();
    useNavigate.mockReturnValue(navigate);
    apiService.getCollections.mockResolvedValue({
      data: [{ id: 5, name: 'Road Trip Mix', image_path: 'road-trip.jpg', album_count: 3 }],
    });
    renderCollections();

    const image = await screen.findByAltText('Road Trip Mix');
    fireEvent.click(image);

    expect(navigate).toHaveBeenCalledWith('/collection/5');
    expect(screen.queryByText(/zoom/i)).not.toBeInTheDocument();
    // The old zoom modal rendered the collection name a second time as a caption.
    expect(screen.getAllByText('Road Trip Mix')).toHaveLength(1);
  });

  test('clicking the card body (not just the image) also navigates', async () => {
    const navigate = vi.fn();
    useNavigate.mockReturnValue(navigate);
    apiService.getCollections.mockResolvedValue({
      data: [{ id: 5, name: 'Road Trip Mix', image_path: null, album_count: 3 }],
    });
    renderCollections();

    fireEvent.click(await screen.findByText('Road Trip Mix'));

    expect(navigate).toHaveBeenCalledWith('/collection/5');
  });
});

describe('Collections page — desktop list mode', () => {
  afterEach(() => {
    useViewModeStore.setState({ mode: 'card' });
  });

  test('renders CollectionResultCard rows instead of the bespoke CoverCollage grid', async () => {
    useViewModeStore.setState({ mode: 'list' });
    apiService.getCollections.mockResolvedValue({
      data: [{ id: 5, name: 'Road Trip Mix', image_path: 'road-trip.jpg', album_count: 3 }],
    });
    renderCollections();

    expect(await screen.findByText('Collection · 3 albums')).toBeInTheDocument();
  });

  test('clicking a row in list mode navigates to the collection', async () => {
    const navigate = vi.fn();
    useNavigate.mockReturnValue(navigate);
    useViewModeStore.setState({ mode: 'list' });
    apiService.getCollections.mockResolvedValue({
      data: [{ id: 5, name: 'Road Trip Mix', image_path: 'road-trip.jpg', album_count: 3 }],
    });
    renderCollections();

    fireEvent.click(await screen.findByText('Road Trip Mix'));

    expect(navigate).toHaveBeenCalledWith('/collection/5');
  });
});

const bigAlbum = (overrides = {}) => ({
  kind: 'album', id: 9, name: 'Ibiza Set', title: 'Ibiza Set', image_path: null,
  track_count: 72, artist: { id: 161, name: 'Various Artists' }, ...overrides,
});

describe('Collections page — large compilation albums', () => {
  afterEach(() => {
    useViewModeStore.setState({ mode: 'card' });
  });

  test('requests large albums', async () => {
    apiService.getCollections.mockResolvedValue({ data: [] });
    renderCollections();
    await screen.findByText('No collections found');
    expect(apiService.getCollections).toHaveBeenCalledWith(null, { includeLargeAlbums: true });
  });

  test('desktop grid: an album entry shows its track count and opens the album page', async () => {
    const navigate = vi.fn();
    useNavigate.mockReturnValue(navigate);
    apiService.getCollections.mockResolvedValue({ data: [bigAlbum()] });
    renderCollections();

    expect(await screen.findByText('72 tracks')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Ibiza Set'));
    expect(navigate).toHaveBeenCalledWith('/album/9');
  });

  test('list mode: an album entry opens the album page', async () => {
    const navigate = vi.fn();
    useNavigate.mockReturnValue(navigate);
    useViewModeStore.setState({ mode: 'list' });
    apiService.getCollections.mockResolvedValue({ data: [bigAlbum()] });
    renderCollections();

    fireEvent.click(await screen.findByText('Ibiza Set'));
    expect(navigate).toHaveBeenCalledWith('/album/9');
  });

  test('collection and album with the same id both render and route correctly', async () => {
    const navigate = vi.fn();
    useNavigate.mockReturnValue(navigate);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    apiService.getCollections.mockResolvedValue({
      data: [
        { kind: 'collection', id: 9, name: 'A Coll', image_path: null, album_count: 2 },
        bigAlbum({ name: 'B Set', title: 'B Set', track_count: 60 }),
      ],
    });
    renderCollections();

    fireEvent.click(await screen.findByText('A Coll'));
    fireEvent.click(screen.getByText('B Set'));
    expect(navigate).toHaveBeenNthCalledWith(1, '/collection/9');
    expect(navigate).toHaveBeenNthCalledWith(2, '/album/9');
    expect(errorSpy.mock.calls.some((args) => String(args[0]).includes('same key'))).toBe(false);
    errorSpy.mockRestore();
  });
});

describe('Collections page — kind filter', () => {
  const mixed = [
    { kind: 'collection', id: 1, name: 'A Coll', image_path: null, album_count: 2 },
    bigAlbum({ name: 'B Set', title: 'B Set' }),
  ];

  test('Collections shows only collections, Albums only albums, All both', async () => {
    apiService.getCollections.mockResolvedValue({ data: mixed });
    renderCollections();
    await screen.findByText('A Coll');
    expect(screen.getByText('B Set')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Collections' }));
    expect(screen.getByText('A Coll')).toBeInTheDocument();
    expect(screen.queryByText('B Set')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Albums' }));
    expect(screen.queryByText('A Coll')).not.toBeInTheDocument();
    expect(screen.getByText('B Set')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('A Coll')).toBeInTheDocument();
    expect(screen.getByText('B Set')).toBeInTheDocument();
  });

  test('the choice is remembered across visits', async () => {
    apiService.getCollections.mockResolvedValue({ data: mixed });
    renderCollections();
    fireEvent.click(await screen.findByRole('button', { name: 'Collections' }));
    expect(localStorage.getItem('collections-filter')).toBe('collections');
  });

  test('no filter control when there are no album entries', async () => {
    apiService.getCollections.mockResolvedValue({ data: [mixed[0]] });
    renderCollections();
    await screen.findByText('A Coll');
    expect(screen.queryByRole('group', { name: 'Filter collections' })).not.toBeInTheDocument();
  });

  test('a persisted filter is ignored when there are no album entries', async () => {
    useCollectionsFilterStore.setState({ filter: 'albums' });
    apiService.getCollections.mockResolvedValue({ data: [mixed[0]] });
    renderCollections();
    expect(await screen.findByText('A Coll')).toBeInTheDocument();
  });
});

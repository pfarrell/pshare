import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import toast from 'react-hot-toast';
import ArtistAliasSection from './ArtistAliasSection';
import { apiService } from '../../../services/api';

vi.mock('react-hot-toast', () => ({ default: { error: vi.fn(), success: vi.fn() } }));
vi.mock('../../../services/api', () => ({
  apiService: { setArtistAliasOf: vi.fn(), searchAdminArtists: vi.fn() },
}));
vi.mock('../../../components/admin/EntitySearchPicker', () => ({
  default: ({ placeholder, onPick }) => (
    <button type="button" onClick={() => onPick({ id: 77, name: 'Picked' })}>{placeholder}</button>
  ),
}));

const renderSection = (props = {}) => {
  const onChanged = vi.fn();
  render(
    <MemoryRouter>
      <ArtistAliasSection artistId={5} aliasOf={null} aliases={[]} onChanged={onChanged} {...props} />
    </MemoryRouter>
  );
  return onChanged;
};

beforeEach(() => {
  vi.clearAllMocks();
  apiService.setArtistAliasOf.mockResolvedValue({ data: {} });
});

describe('ArtistAliasSection', () => {
  it('shows the main artist link and clears it', async () => {
    const onChanged = renderSection({ aliasOf: { id: 9, name: 'John Mellencamp' } });
    expect(screen.getByRole('link', { name: 'John Mellencamp' })).toHaveAttribute('href', '/admin/artist/9');
    expect(screen.getByText(/Alias of/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(apiService.setArtistAliasOf).toHaveBeenCalledWith(5, null);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('lists aliases with links and removes one', async () => {
    const onChanged = renderSection({ aliases: [{ id: 11, name: 'Johnny Cougar' }, { id: 12, name: 'John Cougar' }] });
    expect(screen.getByRole('link', { name: 'Johnny Cougar' })).toHaveAttribute('href', '/admin/artist/11');
    expect(screen.getByRole('link', { name: 'John Cougar' })).toHaveAttribute('href', '/admin/artist/12');
    await userEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    expect(apiService.setArtistAliasOf).toHaveBeenCalledWith(11, null);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('adds an alias from the picker', async () => {
    const onChanged = renderSection();
    await userEvent.click(screen.getByRole('button', { name: '+ Add alias' }));
    await userEvent.click(screen.getByRole('button', { name: 'Search for an artist to add as an alias...' }));
    expect(apiService.setArtistAliasOf).toHaveBeenCalledWith(77, 5);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('sets "Alias of" from the picker', async () => {
    const onChanged = renderSection();
    await userEvent.click(screen.getByRole('button', { name: 'Set main artist' }));
    await userEvent.click(screen.getByRole('button', { name: 'Search for the main artist...' }));
    expect(apiService.setArtistAliasOf).toHaveBeenCalledWith(5, 77);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('sends a numeric artist id even when artistId is a route-param string', async () => {
    renderSection({ artistId: '5' });
    await userEvent.click(screen.getByRole('button', { name: '+ Add alias' }));
    await userEvent.click(screen.getByRole('button', { name: 'Search for an artist to add as an alias...' }));
    expect(apiService.setArtistAliasOf).toHaveBeenCalledWith(77, 5);
  });

  it('sends a numeric artist id on the "Alias of" path with a string artistId', async () => {
    renderSection({ artistId: '5' });
    await userEvent.click(screen.getByRole('button', { name: 'Set main artist' }));
    await userEvent.click(screen.getByRole('button', { name: 'Search for the main artist...' }));
    expect(apiService.setArtistAliasOf).toHaveBeenCalledWith(5, 77);
  });

  it('does not toast a failure when the save worked but the refresh failed', async () => {
    const onChanged = vi.fn().mockRejectedValue(new Error('refresh failed'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderSection({ onChanged, aliasOf: { id: 9, name: 'Main' } });
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('shows the server validation message on a 400', async () => {
    apiService.setArtistAliasOf.mockRejectedValue({
      response: { status: 400, data: { error: 'X has its own aliases and cannot become an alias' } },
    });
    const onChanged = renderSection();
    await userEvent.click(screen.getByRole('button', { name: 'Set main artist' }));
    await userEvent.click(screen.getByRole('button', { name: 'Search for the main artist...' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('X has its own aliases and cannot become an alias'));
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('hides the aliases control when this artist is an alias', () => {
    renderSection({ aliasOf: { id: 9, name: 'Main' } });
    expect(screen.queryByRole('button', { name: '+ Add alias' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set main artist' })).not.toBeInTheDocument();
  });

  it('hides the "Alias of" picker when this artist has aliases', () => {
    renderSection({ aliases: [{ id: 11, name: 'A' }] });
    expect(screen.queryByRole('button', { name: 'Set main artist' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ Add alias' })).toBeInTheDocument();
  });

  it('shows both controls for a plain artist', () => {
    renderSection();
    expect(screen.getByRole('button', { name: 'Set main artist' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ Add alias' })).toBeInTheDocument();
  });
});

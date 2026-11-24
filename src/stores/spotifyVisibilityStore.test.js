import { useSpotifyVisibilityStore, readStoredShow } from './spotifyVisibilityStore';

beforeEach(() => {
  localStorage.clear();
  useSpotifyVisibilityStore.setState({ show: readStoredShow() });
});

describe('spotifyVisibilityStore', () => {
  test('defaults to shown with nothing stored', () => {
    expect(useSpotifyVisibilityStore.getState().show).toBe(true);
  });

  test('toggle flips and persists to show-spotify', () => {
    useSpotifyVisibilityStore.getState().toggle();
    expect(useSpotifyVisibilityStore.getState().show).toBe(false);
    expect(localStorage.getItem('show-spotify')).toBe('0');
    useSpotifyVisibilityStore.getState().toggle();
    expect(localStorage.getItem('show-spotify')).toBe('1');
  });

  test('a stored 0 reads back as hidden', () => {
    localStorage.setItem('show-spotify', '0');
    expect(readStoredShow()).toBe(false);
  });
});

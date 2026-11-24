import { renderHook } from '@testing-library/react';
import { useShowSpotify } from './useShowSpotify';
import { useSpotifyVisibilityStore } from '../../stores/spotifyVisibilityStore';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useCanPlaySpotify } from './useCanPlaySpotify';

vi.mock('../../hooks/useIsMobile', () => ({ useIsMobile: vi.fn() }));
vi.mock('./useCanPlaySpotify', () => ({ useCanPlaySpotify: vi.fn() }));

const run = ({ mobile, canPlay, show }) => {
  useIsMobile.mockReturnValue(mobile);
  useCanPlaySpotify.mockReturnValue(canPlay);
  useSpotifyVisibilityStore.setState({ show });
  return renderHook(() => useShowSpotify()).result.current;
};

describe('useShowSpotify', () => {
  test('desktop follows the pill', () => {
    expect(run({ mobile: false, canPlay: true, show: false })).toBe(false);
    expect(run({ mobile: false, canPlay: false, show: true })).toBe(true);
  });

  test('mobile shows Spotify only when it can play it, ignoring the pill', () => {
    expect(run({ mobile: true, canPlay: false, show: true })).toBe(false);
    expect(run({ mobile: true, canPlay: true, show: false })).toBe(true);
  });
});

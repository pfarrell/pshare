// src/player/spotify/useShowSpotify.js
import { useIsMobile } from '../../hooks/useIsMobile';
import { useCanPlaySpotify } from './useCanPlaySpotify';
import { useSpotifyVisibilityStore } from '../../stores/spotifyVisibilityStore';

// Whether web browse pages (Search, Artist, Album) show Spotify content (#72).
// Desktop follows the header pill; phones have no pill and show Spotify only
// when they can play it (never on iOS). The jukebox doesn't use this.
export const useShowSpotify = () => {
  const isMobile = useIsMobile();
  const canPlay = useCanPlaySpotify();
  const show = useSpotifyVisibilityStore((s) => s.show);
  return isMobile ? canPlay : show;
};

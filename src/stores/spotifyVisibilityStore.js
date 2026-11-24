import { create } from 'zustand';

// The header's Spotify pill (#72): whether browse pages mix in Spotify content.
// Desktop only; phones go by whether they can play Spotify (useShowSpotify).
const STORAGE_KEY = 'show-spotify';

export const readStoredShow = () => localStorage.getItem(STORAGE_KEY) !== '0';

export const useSpotifyVisibilityStore = create((set, get) => ({
  show: readStoredShow(),
  setShow: (show) => {
    localStorage.setItem(STORAGE_KEY, show ? '1' : '0');
    set({ show });
  },
  toggle: () => get().setShow(!get().show),
}));

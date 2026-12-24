import { usePlayerStore } from '../stores/playerStore';
import { apiService } from '../services/api';
import { loadTracks } from '../utils/searchCommands';

// Fetches what a tapped row (or Surprise) should play: an artist or collection
// shuffles, an album or playlist plays in order.
export const fetchTracks = async (target) => {
  if (target.kind === 'track') return [target.track];
  if (target.kind === 'surprise') {
    const { data } = await apiService.getSurprise();
    if (!Array.isArray(data?.tracks)) throw new Error('GET /surprise did not return tracks');
    return data.tracks;
  }
  return loadTracks(target.kind, target);
};

// The app's usual Play: append to the queue and jump to the first new track.
export const playTracks = (target, tracks) => {
  const { addTracks, setQueueSource } = usePlayerStore.getState();
  addTracks(tracks, false, { flashActivity: true, playImmediately: true });
  if (target.kind !== 'track' && target.kind !== 'surprise') {
    setQueueSource({ type: target.kind, id: target.id });
  }
};

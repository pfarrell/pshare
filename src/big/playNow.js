import { usePlayerStore } from '../stores/playerStore';
import { loadTracks } from '../utils/searchCommands';

// Fetches what a tapped row should play: an artist or collection
// shuffles, an album or playlist plays in order.
export const fetchTracks = async (target) => {
  if (target.kind === 'track') return [target.track];
  return loadTracks(target.kind, target);
};

// The app's usual Play: append to the queue and jump to the first new track.
export const playTracks = (target, tracks) => {
  const { addTracks, setQueueSource } = usePlayerStore.getState();
  addTracks(tracks, false, { flashActivity: true, playImmediately: true });
  if (target.kind !== 'track') {
    setQueueSource({ type: target.kind, id: target.id });
  }
};

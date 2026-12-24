import { useEffect, useState, useCallback, useRef } from 'react';
import { apiService } from '../services/api';
import { useProfileFilterStore } from '../stores/profileFilterStore';
import { RECENT_FETCH_SIZE, RECENT_TIMEOUT_MS } from './bigConfig';
import { mixRecent } from './recentMix';
import BigList from './BigList';

const listFrom = async (request) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), RECENT_TIMEOUT_MS);
  });
  try {
    const { data } = await Promise.race([request, timeout]);
    if (!Array.isArray(data)) throw new Error('Expected a list');
    return data;
  } finally {
    clearTimeout(timer);
  }
};

// Recently added and played things, mixed anew on each opening.
const BigRecent = ({ busyKey, message, onPick, onClose, onExit }) => {
  const props = { busyKey, message, onPick, onClose, onExit };
  const profileId = useProfileFilterStore((s) => s.activeProfileId);
  const [state, setState] = useState({ rows: [], loading: true, error: false });
  // Only the latest load may fill the list, so rows never reshuffle under a tap.
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    latestLoad.current += 1;
    const attempt = latestLoad.current;
    setState({ rows: [], loading: true, error: false });
    const requests = {
      addedAlbums: () => apiService.getNewestAlbums(RECENT_FETCH_SIZE, 0, profileId),
      playedAlbums: () => apiService.getRecentAlbums(RECENT_FETCH_SIZE, profileId),
    };
    // These two can't be filtered, so a profile filter leaves them out.
    if (!profileId) {
      requests.playlists = () => apiService.getRecentPlaylists(RECENT_FETCH_SIZE);
      requests.collections = () => apiService.getRecentCollections(RECENT_FETCH_SIZE);
    }
    const names = Object.keys(requests);
    const results = await Promise.allSettled(names.map((name) => listFrom(requests[name]())));
    if (attempt !== latestLoad.current) return;

    const lists = {};
    let failed = false;
    results.forEach((result, i) => {
      if (result.status === 'fulfilled') {
        lists[names[i]] = result.value;
      } else {
        failed = true;
        console.error(`Failed to load recent ${names[i]}:`, result.reason);
      }
    });
    const rows = mixRecent(lists);
    setState({ rows, loading: false, error: failed && !rows.length });
  }, [profileId]);

  useEffect(() => { load(); }, [load]);

  return <BigList title="Recent" {...state} {...props} onRetry={load} />;
};

export default BigRecent;

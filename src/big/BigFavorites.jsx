import { useEffect, useState, useCallback, useRef } from 'react';
import { apiService } from '../services/api';
import { KIND_LABEL } from './bigConfig';
import { shuffle } from './recentMix';
import BigList from './BigList';

const favoriteRows = (favorites) => favorites
  .filter(({ kind, item }) => KIND_LABEL[kind] && item)
  .map(({ kind, item }) => ({
    key: `${kind}:${item.id}`,
    title: (kind === 'album' || kind === 'track' ? item.title : item.name) || 'Untitled',
    subtitle: [KIND_LABEL[kind], item.artist?.name].filter(Boolean).join(' · '),
    target: kind === 'track' ? { kind, id: item.id, track: item } : { kind, id: item.id },
  }));

// All of the user's favorites, shuffled anew on each opening.
const BigFavorites = ({ busyKey, message, onPick, onClose, onExit }) => {
  const props = { busyKey, message, onPick, onClose, onExit };
  const [state, setState] = useState({ rows: [], loading: true, error: false });

  // Only the latest load may fill the list, so rows never reshuffle under a tap.
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    latestLoad.current += 1;
    const attempt = latestLoad.current;
    setState({ rows: [], loading: true, error: false });
    try {
      const { data } = await apiService.getFavorites();
      if (attempt !== latestLoad.current) return;
      setState({ rows: shuffle(favoriteRows(data)), loading: false, error: false });
    } catch (error) {
      console.error('Failed to load favorites:', error);
      if (attempt !== latestLoad.current) return;
      setState({ rows: [], loading: false, error: true });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return <BigList title="Favorites" {...state} {...props} onRetry={load} />;
};

export default BigFavorites;

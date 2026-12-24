import { useEffect, useState, useCallback } from 'react';
import { apiService } from '../services/api';
import BigList from './BigList';

const KIND_LABEL = { artist: 'Artist', album: 'Album', track: 'Track', playlist: 'Playlist', collection: 'Collection' };

// The user's favorites, newest first (the order GET /favorites returns).
const favoriteRows = (favorites) => favorites
  .filter(({ kind, item }) => KIND_LABEL[kind] && item)
  .map(({ kind, item }) => ({
    key: `${kind}:${item.id}`,
    title: (kind === 'album' || kind === 'track' ? item.title : item.name) || 'Untitled',
    subtitle: [KIND_LABEL[kind], item.artist?.name].filter(Boolean).join(' · '),
    target: kind === 'track' ? { kind, id: item.id, track: item } : { kind, id: item.id },
  }));

const BigFavorites = ({ busyKey, message, onPick, onClose, onExit }) => {
  const props = { busyKey, message, onPick, onClose, onExit };
  const [state, setState] = useState({ rows: [], loading: true, error: false });

  const load = useCallback(async () => {
    setState({ rows: [], loading: true, error: false });
    try {
      const { data } = await apiService.getFavorites();
      setState({ rows: favoriteRows(data), loading: false, error: false });
    } catch (error) {
      console.error('Failed to load favorites:', error);
      setState({ rows: [], loading: false, error: true });
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return <BigList title="Favorites" {...state} {...props} onRetry={load} />;
};

export default BigFavorites;

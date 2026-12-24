import { useEffect, useState, useCallback } from 'react';
import { apiService } from '../services/api';
import { useProfileFilterStore } from '../stores/profileFilterStore';
import BigList from './BigList';

export const RECENT_SIZE = 30;

// Newest albums, following the profile filter like the Recent page.
const BigRecent = ({ busyKey, message, onPick, onClose, onExit }) => {
  const props = { busyKey, message, onPick, onClose, onExit };
  const profileId = useProfileFilterStore((s) => s.activeProfileId);
  const [state, setState] = useState({ rows: [], loading: true, error: false });

  const load = useCallback(async () => {
    setState({ rows: [], loading: true, error: false });
    try {
      const { data } = await apiService.getNewestAlbums(RECENT_SIZE, 0, profileId);
      const rows = data.map((album) => ({
        key: `album:${album.id}`,
        title: album.title || 'Untitled',
        subtitle: album.artist?.name ?? '',
        target: { kind: 'album', id: album.id },
      }));
      setState({ rows, loading: false, error: false });
    } catch (error) {
      console.error('Failed to load recent albums:', error);
      setState({ rows: [], loading: false, error: true });
    }
  }, [profileId]);

  useEffect(() => { load(); }, [load]);

  return <BigList title="Recent" {...state} {...props} onRetry={load} />;
};

export default BigRecent;

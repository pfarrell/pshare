// src/pages/Recent.jsx
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiService } from '../services/api';
import { useProfileFilterStore } from '../stores/profileFilterStore';
import AlbumGrid from '../components/AlbumGrid';
import Loading from '../components/Loading';
import Retry from '../components/Retry';

const PAGE_SIZE = 60;

// Recently added albums (GET /albums/newest): newest approved track first, so
// an album that just got new tracks counts too. Follows the profile filter.
const RecentFeed = ({ activeProfileId }) => {
  const [albums, setAlbums] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const loadingRef = useRef(false);

  const load = useCallback(async (offset) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const response = await apiService.getNewestAlbums(PAGE_SIZE, offset, activeProfileId);
      const page = Array.isArray(response?.data) ? response.data : [];
      setAlbums((prev) => {
        const seen = new Set(prev.map((a) => a.id));
        return offset === 0 ? page : prev.concat(page.filter((a) => !seen.has(a.id)));
      });
      setHasMore(page.length === PAGE_SIZE);
    } catch (err) {
      console.error('Recent albums error:', err);
      setError('Failed to load recent albums');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [activeProfileId]);

  useEffect(() => { load(0); }, [load]);

  if (error && albums.length === 0) return <Retry message={error} onRetry={() => load(0)} />;
  if (loading && albums.length === 0) return <Loading message="Loading recent albums" />;

  return (
    <div style={{ padding: '1rem' }}>
      <h1 style={{ fontSize: '1.75rem', fontWeight: 'bold', marginBottom: '1.5rem', color: 'var(--color-border)' }}>
        Recently added
      </h1>
      {albums.length === 0 ? (
        <p style={{ color: 'var(--color-text-faint)' }}>Nothing added yet.</p>
      ) : (
        <AlbumGrid albums={albums} />
      )}
      {error && albums.length > 0 && <p style={{ color: '#ef4444', textAlign: 'center' }}>{error}</p>}
      {hasMore && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '1.5rem' }}>
          <button
            type="button"
            onClick={() => load(albums.length)}
            disabled={loading}
            style={{ padding: '0.5rem 1.25rem', backgroundColor: '#3b82f6', color: 'white', borderRadius: '4px', border: 'none', cursor: 'pointer' }}
          >
            {loading ? 'Loading…' : 'Load more'}
          </button>
        </div>
      )}
    </div>
  );
};

const Recent = () => {
  const { activeProfileId } = useProfileFilterStore();
  // Keyed so a filter change starts over from an empty list.
  return <RecentFeed key={activeProfileId ?? ''} activeProfileId={activeProfileId ?? null} />;
};

export default Recent;

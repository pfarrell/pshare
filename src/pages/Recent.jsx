// src/pages/Recent.jsx
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiService } from '../services/api';
import { useProfileFilterStore } from '../stores/profileFilterStore';
import AlbumGrid from '../components/AlbumGrid';
import Loading from '../components/Loading';
import Retry from '../components/Retry';
import RecentKindToggle from '../components/RecentKindToggle';
import { useRecentKindStore } from '../stores/recentKindStore';

const PAGE_SIZE = 60;

const FEEDS = {
  // Recently added (GET /albums/newest): newest approved track first, so an
  // album that just got new tracks counts too.
  uploads: {
    fetchPage: (offset, profileId) => apiService.getNewestAlbums(PAGE_SIZE, offset, profileId),
    empty: 'Nothing added yet.',
  },
  // Recently played (GET /albums/recent): latest play first. Everyone's plays,
  // since play logs don't record the user.
  plays: {
    fetchPage: (offset, profileId) => apiService.getRecentAlbums(PAGE_SIZE, profileId, offset),
    empty: 'Nothing played yet.',
  },
};

// One of the feeds above, paged. Both follow the profile filter.
const RecentFeed = ({ kind, activeProfileId }) => {
  const { fetchPage, empty } = FEEDS[kind];
  const [albums, setAlbums] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const loadingRef = useRef(false);
  // Counted from what the server sent, not what's listed: repeats are dropped,
  // and asking again from albums.length could fetch the same page forever.
  const nextOffsetRef = useRef(0);

  const load = useCallback(async (offset) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const response = await fetchPage(offset, activeProfileId);
      const page = Array.isArray(response?.data) ? response.data : [];
      setAlbums((prev) => {
        const seen = new Set(prev.map((a) => a.id));
        return offset === 0 ? page : prev.concat(page.filter((a) => !seen.has(a.id)));
      });
      nextOffsetRef.current = offset + page.length;
      setHasMore(page.length === PAGE_SIZE);
    } catch (err) {
      console.error('Recent albums error:', err);
      setError('Failed to load recent albums');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [fetchPage, activeProfileId]);

  useEffect(() => { load(0); }, [load]);

  if (error && albums.length === 0) return <Retry message={error} onRetry={() => load(0)} />;
  if (loading && albums.length === 0) return <Loading message="Loading recent albums" />;

  return (
    <>
      {albums.length === 0 ? (
        <p style={{ color: 'var(--color-text-faint)' }}>{empty}</p>
      ) : (
        <AlbumGrid albums={albums} />
      )}
      {error && albums.length > 0 && <p style={{ color: '#ef4444', textAlign: 'center' }}>{error}</p>}
      {hasMore && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '1.5rem' }}>
          <button
            type="button"
            onClick={() => load(nextOffsetRef.current)}
            disabled={loading}
            style={{ padding: '0.5rem 1.25rem', backgroundColor: '#3b82f6', color: 'white', borderRadius: '4px', border: 'none', cursor: 'pointer' }}
          >
            {loading ? 'Loading…' : 'Load more'}
          </button>
        </div>
      )}
    </>
  );
};

const Recent = () => {
  const { activeProfileId } = useProfileFilterStore();
  const kind = useRecentKindStore((s) => s.kind);

  // The toggle sits outside the feed so it stays put while the feed loads or
  // fails. The feed is keyed so a change of choice or filter starts over from
  // an empty list, and an answer for the old one has nowhere to land.
  return (
    <div style={{ padding: '1rem' }}>
      <div style={{ marginBottom: '1rem' }}>
        <RecentKindToggle />
      </div>
      <RecentFeed key={`${kind}:${activeProfileId ?? ''}`} kind={kind} activeProfileId={activeProfileId ?? null} />
    </div>
  );
};

export default Recent;

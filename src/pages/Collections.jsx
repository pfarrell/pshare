// src/pages/Collections.jsx
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiService } from '../services/api';
import Loading from '../components/Loading';
import Retry from '../components/Retry';
import CollectionResultCard from '../components/CollectionResultCard';
import AlbumCard from '../components/AlbumCard';
import CoverCollage from '../components/CoverCollage';
import CardGrid from '../components/CardGrid';
import CollectionsKindFilter from '../components/CollectionsKindFilter';
import { useIsMobile } from '../hooks/useIsMobile';
import { useViewModeStore } from '../stores/viewModeStore';
import { useCollectionsFilterStore } from '../stores/collectionsFilterStore';
import { formatCount } from '../utils/formatters';

// Entries are collections, plus (via includeLargeAlbums) big compilation
// albums marked kind: 'album' — a collection and an album can share an id.
const isAlbum = (item) => item.kind === 'album';
const itemKey = (item) => `${item.kind ?? 'collection'}-${item.id}`;
const itemPath = (item) => (isAlbum(item) ? `/album/${item.id}` : `/collection/${item.id}`);

export default function Collections() {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const viewMode = useViewModeStore((s) => s.mode);
  const filter = useCollectionsFilterStore((s) => s.filter);
  const [allItems, setAllItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    loadCollections();
  }, []);

  const loadCollections = async () => {
    try {
      setLoading(true);
      setError(null);
      const response = await apiService.getCollections(null, { includeLargeAlbums: true });
      setAllItems(response.data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  if (loading) return <Loading />;
  if (error) return <Retry message={error} onRetry={loadCollections} />;

  // The filter only means something when albums are mixed in; without any,
  // a remembered 'albums' choice must not hide every collection.
  const hasAlbums = allItems.some(isAlbum);
  const collections = !hasAlbums || filter === 'all'
    ? allItems
    : allItems.filter((item) => isAlbum(item) === (filter === 'albums'));

  return (
    <div style={{ padding: '2rem', paddingBottom: '8rem', maxWidth: '1400px', margin: '0 auto' }}>
      {hasAlbums && (
        <div style={{ marginBottom: '1rem' }}>
          <CollectionsKindFilter />
        </div>
      )}
      {collections.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--color-text-muted)' }}>
          <p style={{ fontSize: '1.125rem' }}>No collections found</p>
        </div>
      ) : (isMobile || viewMode === 'list') ? (
        <div className="artist-grid">
          <CardGrid>
            {collections.map((collection) => isAlbum(collection) ? (
              <AlbumCard
                key={itemKey(collection)}
                album={collection}
                artist={collection.artist}
                imageUrl={apiService.getImageUrl(collection.image_path, 'album_small')}
                onClick={() => navigate(itemPath(collection))}
              />
            ) : (
              <CollectionResultCard
                key={itemKey(collection)}
                collection={collection}
                imageUrl={apiService.getImageUrl(collection.image_path, 'album_small')}
                previewAlbums={collection.preview_albums}
                onClick={() => navigate(`/collection/${collection.id}`)}
              />
            ))}
          </CardGrid>
        </div>
      ) : (
        <div className="artist-grid" style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
          gap: '1.5rem'
        }}>
          {collections.map((collection) => (
            <div
              key={itemKey(collection)}
              onClick={() => navigate(itemPath(collection))}
              style={{
                cursor: 'pointer',
                backgroundColor: 'var(--color-bg-surface)',
                borderRadius: '0.5rem',
                boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.1)',
                overflow: 'hidden',
                transition: 'transform 0.2s',
              }}
              onMouseEnter={(e) => e.currentTarget.style.transform = 'scale(1.05)'}
              onMouseLeave={(e) => e.currentTarget.style.transform = 'scale(1)'}
            >
              <div style={{
                width: '100%',
                paddingBottom: '100%',
                position: 'relative',
                backgroundColor: 'var(--color-border)'
              }}>
                <div style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' }}>
                  <CoverCollage
                    imagePath={collection.image_path}
                    items={isAlbum(collection) ? [] : collection.preview_albums}
                    alt={collection.name}
                    placeholderGlyph={isAlbum(collection) ? '♫' : '▣'}
                    imageContext="album_small"
                  />
                </div>
              </div>

              <div style={{ padding: '1rem' }}>
                <h3 style={{
                  fontSize: '1rem',
                  fontWeight: '600',
                  color: 'var(--color-text-primary)',
                  margin: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  lineHeight: 1.3
                }}>
                  {collection.name}
                </h3>
                {isAlbum(collection) && (
                  <p style={{ fontSize: '0.7rem', color: 'var(--color-text-faint)', margin: '0.125rem 0 0 0' }}>
                    {formatCount(collection.track_count, 'track')}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

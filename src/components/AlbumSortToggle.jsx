import { useArtistAlbumSortStore } from '../stores/artistAlbumSortStore';

const OPTIONS = [
  { value: 'release', label: 'Release' },
  { value: 'added', label: 'Recently added' },
];

// Segmented Release / Recently added control above the artist page's album grid.
const AlbumSortToggle = () => {
  const { sort, setSort } = useArtistAlbumSortStore();

  return (
    <div
      role="group"
      aria-label="Sort albums"
      style={{ display: 'inline-flex', background: 'var(--color-bg-surface-muted, #f3f4f6)', borderRadius: '20px', padding: '3px' }}
    >
      {OPTIONS.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          aria-pressed={sort === value}
          onClick={() => setSort(value)}
          style={{
            background: sort === value ? '#3b82f6' : 'none',
            color: sort === value ? 'white' : 'var(--color-text-muted, #6b7280)',
            padding: '4px 14px', borderRadius: '18px',
            fontSize: '0.75rem', fontWeight: '600',
            border: 'none', cursor: 'pointer',
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
};

export default AlbumSortToggle;

import { useCollectionsFilterStore } from '../stores/collectionsFilterStore';

const OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'collections', label: 'Collections' },
  { value: 'albums', label: 'Albums' },
];

// Segmented All / Collections / Albums control above the Collections page
// grid (same look as the Artist page's AlbumSortToggle).
const CollectionsKindFilter = () => {
  const { filter, setFilter } = useCollectionsFilterStore();

  return (
    <div
      role="group"
      aria-label="Filter collections"
      style={{ display: 'inline-flex', background: 'var(--color-bg-surface-muted, #f3f4f6)', borderRadius: '20px', padding: '3px' }}
    >
      {OPTIONS.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          aria-pressed={filter === value}
          onClick={() => setFilter(value)}
          style={{
            background: filter === value ? '#3b82f6' : 'none',
            color: filter === value ? 'white' : 'var(--color-text-muted, #6b7280)',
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

export default CollectionsKindFilter;

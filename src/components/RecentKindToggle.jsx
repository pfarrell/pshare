import { useRecentKindStore } from '../stores/recentKindStore';

const OPTIONS = [
  { value: 'uploads', label: 'Recent uploads' },
  { value: 'plays', label: 'Recent plays' },
];

// Segmented Recent uploads / Recent plays control above the Recent page grid
// (same look as CollectionsKindFilter).
const RecentKindToggle = () => {
  const { kind, setKind } = useRecentKindStore();

  return (
    <div
      role="group"
      aria-label="Recent view"
      style={{ display: 'inline-flex', background: 'var(--color-bg-surface-muted, #f3f4f6)', borderRadius: '20px', padding: '3px' }}
    >
      {OPTIONS.map(({ value, label }) => (
        <button
          key={value}
          type="button"
          aria-pressed={kind === value}
          onClick={() => setKind(value)}
          style={{
            background: kind === value ? '#3b82f6' : 'none',
            color: kind === value ? 'white' : 'var(--color-text-muted, #6b7280)',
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

export default RecentKindToggle;

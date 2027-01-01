import { useAuthStore } from '../stores/authStore';
import { KIND_LABEL, NAME_ROWS, RANGES, RANGE_COLUMNS, SONG_ROWS } from './bigConfig';
import { useBigSearchStore } from './bigSearchStore';
import { useKeypadSearch } from './useKeypadSearch';
import BigRow from './BigRow';

const nameRow = (item) => ({
  key: `${item.kind}:${item.id}`,
  title: item.name,
  subtitle: [item.favorite && '★', KIND_LABEL[item.kind], item.subtitle].filter(Boolean).join(' · '),
  target: item,
});

const songRow = (track) => ({
  key: `track:${track.id}`,
  title: track.title,
  subtitle: ['Song', track.artist?.name].filter(Boolean).join(' · '),
  target: { kind: 'track', id: track.id, track },
});

// Always `count` slots, so the rows below never move.
const slots = (items, count, toRow) =>
  Array.from({ length: count }, (_, i) => (items[i] ? toRow(items[i]) : null));

// Results in the top half, range buttons in the bottom half. Nothing moves or
// changes meaning as results change.
const BigSearch = ({ busyKey, message, onEdit, onPick, onClose }) => {
  const userId = useAuthStore((s) => s.user?.id);
  const { taps, tap, undo, clear } = useBigSearchStore();

  const { names, tracks, failed, done, retry } = useKeypadSearch(taps, RANGES, userId);
  const rows = [...slots(names, NAME_ROWS, nameRow), ...slots(tracks, SONG_ROWS, songRow)];
  // An error message is about the last pick, so changing the search drops it.
  const edit = (action) => {
    onEdit();
    action();
  };

  let note = message;
  if (!note && failed) note = 'Couldn’t search';
  // done is never true below the tap count that searches.
  if (!note && done && !names.length && !tracks.length) note = 'No matches';

  return (
    <div className="big-search">
      <div className="big-half big-results">
        <div className="big-bar">
          <div className="big-status" role="status">
            <div className="big-taps" data-testid="big-taps">
              {taps.length ? (
                <>
                  {/* Each tap is its range's first letter; the count stays put when the code is cut off. */}
                  <span className="big-taps-count" aria-hidden="true">{taps.length}</span>
                  <span className="big-taps-code" aria-hidden="true">
                    <span>{taps.map((t) => RANGES[t].label[0]).join(' ')}</span>
                  </span>
                  <span className="big-sr-only">
                    {`${taps.length} ${taps.length === 1 ? 'tap' : 'taps'}: ${taps.map((t) => RANGES[t].label).join(', ')}`}
                  </span>
                </>
              ) : (
                <span className="big-taps-hint">Tap each letter’s range</span>
              )}
            </div>
            <div className="big-note">{note}</div>
          </div>
          {failed && (
            <button type="button" className="big-bar-button" onClick={() => edit(retry)}>Retry</button>
          )}
          <button type="button" className="big-bar-button" onClick={onClose}>Back</button>
        </div>
        <div className="big-rows">
          {rows.map((row, i) => (
            <BigRow
              key={i}
              title={row?.title}
              subtitle={row?.subtitle}
              busy={!!row && busyKey === row.key}
              onClick={() => onPick(row.target)}
            />
          ))}
        </div>
      </div>
      <div className="big-half big-keys">
        <div className="big-ranges" style={{ gridTemplateColumns: `repeat(${RANGE_COLUMNS}, 1fr)` }}>
          {RANGES.map((range, i) => (
            <button type="button" key={range.label} className="big-key" onClick={() => edit(() => tap(i))}>
              <span>{range.label}</span>
              {range.extra && <span className="big-key-extra">{range.extra}</span>}
            </button>
          ))}
        </div>
        <div className="big-actions">
          <button type="button" className="big-action" onClick={() => edit(undo)}>⌫ Undo</button>
          <button type="button" className="big-action" onClick={() => edit(clear)}>Clear</button>
        </div>
      </div>
    </div>
  );
};

export default BigSearch;

import { useEffect, useMemo } from 'react';
import { useAuthStore } from '../stores/authStore';
import { useProfileFilterStore } from '../stores/profileFilterStore';
import { KIND_LABEL, NAME_ROWS, RANGES, RANGE_COLUMNS, SONG_ROWS } from './bigConfig';
import { useBigLibraryStore } from './bigLibraryStore';
import { useBigSearchStore } from './bigSearchStore';
import { searchByTaps } from './rangeMatch';
import { useSongSearch } from './useSongSearch';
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
  const profileId = useProfileFilterStore((s) => s.activeProfileId);
  const { items, status, load } = useBigLibraryStore();
  const { taps, tap, undo, clear } = useBigSearchStore();

  useEffect(() => { load(userId, profileId); }, [load, userId, profileId]);

  const results = useMemo(() => searchByTaps(items, taps, RANGES), [items, taps]);
  const songs = useSongSearch(taps, RANGES, userId, profileId);
  const rows = [...slots(results, NAME_ROWS, nameRow), ...slots(songs.tracks, SONG_ROWS, songRow)];
  // An error message is about the last pick, so changing the search drops it.
  const edit = (action) => {
    onEdit();
    action();
  };

  let note = message;
  if (!note && songs.failed) note = status === 'error' ? 'Couldn’t load names or songs' : 'Couldn’t search songs';
  if (!note && status === 'loading') note = 'Loading names…';
  if (!note && status === 'error') note = 'Couldn’t load all names';
  // Only once both searches have finished: songs.done is never true below the
  // tap count that searches them.
  if (!note && status === 'ready' && songs.done && !results.length && !songs.tracks.length) note = 'No matches';

  return (
    <div className="big-search">
      <div className="big-half big-results">
        <div className="big-bar">
          <div className="big-status" role="status">
            <div className="big-taps" data-testid="big-taps">
              {taps.length
                ? <span>{taps.map((t) => RANGES[t].label).join('  ')}</span>
                : <span className="big-taps-hint">Tap each letter’s range</span>}
            </div>
            <div className="big-note">{note}</div>
          </div>
          {status === 'error' && (
            <button type="button" className="big-bar-button" onClick={() => load(userId, profileId)}>Retry</button>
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

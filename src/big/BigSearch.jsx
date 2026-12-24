import { useEffect, useMemo } from 'react';
import { useAuthStore } from '../stores/authStore';
import { useProfileFilterStore } from '../stores/profileFilterStore';
import { LAYOUTS, NAME_ROWS, SONG_ROWS } from './bigConfig';
import { useBigLibraryStore } from './bigLibraryStore';
import { useBigSearchStore } from './bigSearchStore';
import { searchByTaps } from './rangeMatch';
import { useSongSearch } from './useSongSearch';
import BigRow from './BigRow';

const KIND_LABEL = { artist: 'Artist', album: 'Album', playlist: 'Playlist' };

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
const BigSearch = ({ busyKey, message, onEdit, onPick, onClose, onExit }) => {
  const userId = useAuthStore((s) => s.user?.id);
  const profileId = useProfileFilterStore((s) => s.activeProfileId);
  const { items, status, load } = useBigLibraryStore();
  const { layout, taps, tap, undo, clear, setLayout } = useBigSearchStore();
  const { ranges, columns } = LAYOUTS[layout];

  useEffect(() => { load(userId, profileId); }, [load, userId, profileId]);

  const results = useMemo(() => searchByTaps(items, taps, ranges), [items, taps, ranges]);
  const songs = useSongSearch(taps, ranges, userId, profileId);
  const rows = [...slots(results, NAME_ROWS, nameRow), ...slots(songs.tracks, SONG_ROWS, songRow)];
  const layoutIds = Object.keys(LAYOUTS).map(Number);
  const nextLayout = layoutIds[(layoutIds.indexOf(layout) + 1) % layoutIds.length];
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
          <button
            type="button"
            className="big-bar-button"
            aria-label={`Switch to ${nextLayout} ranges`}
            onClick={() => edit(() => setLayout(nextLayout))}
          >
            {layout} keys
          </button>
          <div className="big-status" role="status">
            <div className="big-taps" data-testid="big-taps">
              <span>{taps.length ? taps.map((t) => ranges[t].label).join('  ') : 'Tap each letter’s range'}</span>
            </div>
            <div className="big-note">{note}</div>
          </div>
          {status === 'error' && (
            <button type="button" className="big-bar-button" onClick={() => load(userId, profileId)}>Retry</button>
          )}
          <button type="button" className="big-bar-button" onClick={onExit}>Exit</button>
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
        <div className="big-ranges" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
          {ranges.map((range, i) => (
            <button type="button" key={range.label} className="big-key" onClick={() => edit(() => tap(i))}>
              <span>{range.label}</span>
              {range.extra && <span className="big-key-extra">{range.extra}</span>}
            </button>
          ))}
        </div>
        <div className="big-actions">
          <button type="button" className="big-action" onClick={() => edit(undo)}>⌫ Undo</button>
          <button type="button" className="big-action" onClick={() => edit(clear)}>Clear</button>
          <button type="button" className="big-action" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
};

export default BigSearch;

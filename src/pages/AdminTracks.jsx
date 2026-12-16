import { useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { apiService } from '../services/api';
import { getErrorMessage } from '../utils/errors';
import { useFetch } from '../hooks/useFetch';
import { useEntitySearch } from '../hooks/useEntitySearch';
import Loading from '../components/Loading';
import Retry from '../components/Retry';
import Pagination from '../components/admin/Pagination';
import EntitySearchPicker from '../components/admin/EntitySearchPicker';

const PAGE_SIZE = 50;
const EMPTY_FILTERS = { q: '', missingTitle: false, missingArtist: false, various: false, hasMbid: 'any' };

const inputStyle = {
  padding: '0.4rem', fontSize: '0.875rem', border: '1px solid var(--color-border)', borderRadius: '4px',
  backgroundColor: 'var(--color-bg-surface)', color: 'var(--color-text-primary)',
};
const btn = (bg, disabled) => ({
  padding: '0.4rem 0.75rem', backgroundColor: bg, color: 'white', border: 'none', borderRadius: '4px',
  cursor: disabled ? 'not-allowed' : 'pointer', fontSize: '0.8rem', opacity: disabled ? 0.6 : 1,
});
const cardStyle = {
  backgroundColor: 'var(--color-bg-surface)', borderRadius: '0.5rem', padding: '1rem', marginBottom: '1rem',
  boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.1)',
};
const cell = { padding: '0.4rem 0.5rem', textAlign: 'left', verticalAlign: 'top', borderBottom: '1px solid var(--color-border)' };
const scrollBox = { overflowX: 'auto', maxWidth: '100%' };

// Numeric compare so a stored "01" or "1/12" isn't a change from 1.
const numberChanged = (current, proposed) =>
  proposed.trackNumber != null && parseInt(current.trackNumber ?? '', 10) !== proposed.trackNumber;

const MAX_SELECTION = 500;

// What Apply would change for one preview row, as the request item (only
// fields that differ) — null when nothing differs.
const changesFor = (row) => {
  const { current, proposed } = row;
  const item = { trackId: row.trackId };
  let changed = false;
  if (proposed.title && proposed.title !== current.title) { item.title = proposed.title; changed = true; }
  if (numberChanged(current, proposed)) {
    item.trackNumber = proposed.trackNumber; changed = true;
  }
  if (proposed.artist && (proposed.artist.libraryArtistId == null || proposed.artist.libraryArtistId !== current.artist?.id)) {
    item.artist = { name: proposed.artist.name, mbid: proposed.artist.mbid }; changed = true;
  }
  return changed ? item : null;
};

const Diff = ({ from, to, changed }) => (
  <span style={{ color: changed ? 'var(--color-text-primary)' : 'var(--color-text-muted)' }}>
    {from || '—'}{changed && <> → <strong>{to}</strong></>}
  </span>
);

export default function AdminTracks() {
  const [draft, setDraft] = useState(EMPTY_FILTERS); // the form
  const [filters, setFilters] = useState(EMPTY_FILTERS); // what the list is fetched with
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(() => new Set());
  const [preview, setPreview] = useState(null); // { items, skipped, checked:Set } | null
  const [busy, setBusy] = useState(false);
  const [bulkKind, setBulkKind] = useState(null); // 'artist' | 'album' | null
  const [bulkTarget, setBulkTarget] = useState(null); // picked artist/album
  const artistSearch = useEntitySearch('artist-admin');
  const albumSearch = useEntitySearch('album');

  const { data, loading, error, reload } = useFetch(
    () => apiService.getAdminTracks({ ...filters, page, limit: PAGE_SIZE }).then((r) => r.data),
    [filters, page]
  );
  const rows = data?.tracks ?? [];
  const pagination = data?.pagination;
  // an edit can empty the last page of a filtered view: step back onto a real one
  if (pagination && page > pagination.totalPages) setPage(pagination.totalPages);

  const applyFilters = (next) => { setFilters(next); setPage(1); setSelected(new Set()); setPreview(null); closeBulk(); };
  const changeFlag = (key, value) => {
    const next = { ...draft, [key]: value };
    setDraft(next);
    applyFilters({ ...next, q: filters.q });
  };
  const submitSearch = (e) => { e.preventDefault(); applyFilters({ ...draft }); };

  const pageIds = rows.map((r) => r.id);
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const toggleAllOnPage = () => setSelected((prev) => {
    const next = new Set(prev);
    pageIds.forEach((id) => (allOnPage ? next.delete(id) : next.add(id)));
    return next;
  });
  const toggleOne = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const selectedIds = [...selected];

  const closeBulk = () => { setBulkKind(null); setBulkTarget(null); artistSearch.reset(); albumSearch.reset(); };

  // ---- Refresh from MusicBrainz ----
  const runPreview = async () => {
    closeBulk();
    setBusy(true);
    try {
      const { data: result } = await apiService.previewTracksMusicbrainz(selectedIds);
      setPreview({ items: result.items, skipped: result.skipped, checked: new Set(result.items.map((i) => i.trackId)) });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to preview MusicBrainz refresh'));
    } finally {
      setBusy(false);
    }
  };

  const togglePreviewRow = (trackId) => setPreview((p) => {
    const checked = new Set(p.checked);
    if (checked.has(trackId)) checked.delete(trackId); else checked.add(trackId);
    return { ...p, checked };
  });

  const applyItems = preview
    ? preview.items.filter((row) => preview.checked.has(row.trackId)).map(changesFor).filter(Boolean)
    : [];

  const runApply = async () => {
    setBusy(true);
    try {
      const { data: result } = await apiService.applyTracksMusicbrainz(applyItems);
      const created = result.createdArtists.length;
      toast.success(`Updated ${result.updated.length} track${result.updated.length === 1 ? '' : 's'}${created ? `, created ${created} artist${created === 1 ? '' : 's'}` : ''}.`);
      setPreview(null);
      setSelected(new Set());
      reload();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to apply changes'));
    } finally {
      setBusy(false);
    }
  };

  // ---- Bulk set artist / album ----
  const runBulk = async () => {
    setBusy(true);
    try {
      const change = bulkKind === 'artist' ? { artistId: bulkTarget.id } : { albumId: bulkTarget.id };
      const { data: result } = await apiService.bulkSetTracks(selectedIds, change);
      toast.success(`Updated ${result.updated} track${result.updated === 1 ? '' : 's'}.`);
      closeBulk();
      setSelected(new Set());
      reload();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update tracks'));
    } finally {
      setBusy(false);
    }
  };

  const search = bulkKind === 'artist' ? artistSearch : albumSearch;
  const targetLabel = bulkTarget && (bulkKind === 'artist' ? bulkTarget.name : bulkTarget.title);
  const n = selectedIds.length;

  return (
    <div style={{ padding: '1rem', backgroundColor: 'var(--color-bg-surface-muted)', minHeight: '100%', boxSizing: 'border-box', maxWidth: '100%' }}>
      <h1 style={{ fontSize: '1.75rem', fontWeight: 'bold', color: 'var(--color-text-primary)', marginBottom: '1rem' }}>Tracks</h1>

      <div style={cardStyle}>
        <form onSubmit={submitSearch} style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
          <input
            type="text"
            aria-label="Search tracks"
            placeholder="Title, artist or album"
            value={draft.q}
            onChange={(e) => setDraft({ ...draft, q: e.target.value })}
            style={{ ...inputStyle, flex: '1 1 200px', minWidth: 0 }}
          />
          <button type="submit" style={btn('#3b82f6')}>Search</button>
        </form>
        <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center', fontSize: '0.875rem', color: 'var(--color-text-primary)' }}>
          <label><input type="checkbox" checked={draft.missingTitle} onChange={(e) => changeFlag('missingTitle', e.target.checked)} /> Missing title</label>
          <label><input type="checkbox" checked={draft.missingArtist} onChange={(e) => changeFlag('missingArtist', e.target.checked)} /> Missing artist</label>
          <label><input type="checkbox" checked={draft.various} onChange={(e) => changeFlag('various', e.target.checked)} /> Artist is Various</label>
          <label>
            Recording MBID{' '}
            <select value={draft.hasMbid} onChange={(e) => changeFlag('hasMbid', e.target.value)} style={inputStyle}>
              <option value="any">Any</option>
              <option value="true">Has MBID</option>
              <option value="false">No MBID</option>
            </select>
          </label>
        </div>
      </div>

      {n > 0 && (
        <div style={{ ...cardStyle, display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <strong style={{ color: 'var(--color-text-primary)' }}>{n} selected</strong>
          {n > MAX_SELECTION && <span style={{ color: '#b91c1c', fontSize: '0.8rem' }}>At most {MAX_SELECTION} at a time</span>}
          <button disabled={busy || n > MAX_SELECTION} onClick={runPreview} style={btn('#3b82f6', busy || n > MAX_SELECTION)}>Refresh from MusicBrainz</button>
          <button disabled={busy || n > MAX_SELECTION} onClick={() => { setPreview(null); closeBulk(); setBulkKind('artist'); }} style={btn('#6366f1', busy || n > MAX_SELECTION)}>Set artist…</button>
          <button disabled={busy || n > MAX_SELECTION} onClick={() => { setPreview(null); closeBulk(); setBulkKind('album'); }} style={btn('#6366f1', busy || n > MAX_SELECTION)}>Set album…</button>
          <button disabled={busy} onClick={() => setSelected(new Set())} style={btn('var(--color-text-muted)', busy)}>Clear selection</button>
        </div>
      )}

      {bulkKind && (
        <div style={cardStyle}>
          <h2 style={{ fontSize: '1rem', marginBottom: '0.5rem', color: 'var(--color-text-primary)' }}>Set {bulkKind} on {n} track{n === 1 ? '' : 's'}</h2>
          {!bulkTarget ? (
            <EntitySearchPicker
              search={search}
              placeholder={bulkKind === 'artist' ? 'Search for an artist…' : 'Search for an album…'}
              renderItem={(item) => (bulkKind === 'artist'
                ? <div style={{ fontWeight: 500 }}>{item.name}</div>
                : <><div style={{ fontWeight: 500 }}>{item.title}</div><div style={{ fontSize: '0.875rem', color: 'var(--color-text-muted)' }}>{item.artist?.name}</div></>)}
              onPick={setBulkTarget}
            />
          ) : (
            <div style={{ color: 'var(--color-text-primary)' }}>
              <p style={{ marginBottom: '0.75rem' }}>
                Set the {bulkKind} of <strong>{n} track{n === 1 ? '' : 's'}</strong> to <strong>{targetLabel}</strong>?
              </p>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button disabled={busy} onClick={runBulk} style={btn('#16a34a', busy)}>Confirm: update {n} track{n === 1 ? '' : 's'}</button>
                <button disabled={busy} onClick={() => setBulkTarget(null)} style={btn('var(--color-text-muted)', busy)}>Back</button>
              </div>
            </div>
          )}
          {!bulkTarget && <button onClick={closeBulk} style={btn('var(--color-text-muted)')}>Cancel</button>}
        </div>
      )}

      {preview && (
        <div style={cardStyle}>
          <h2 style={{ fontSize: '1rem', marginBottom: '0.5rem', color: 'var(--color-text-primary)' }}>MusicBrainz refresh preview</h2>
          {preview.items.length === 0 ? (
            <p style={{ color: 'var(--color-text-muted)' }}>None of the selected tracks can be refreshed.</p>
          ) : (
            <div style={scrollBox}>
              <table style={{ borderCollapse: 'collapse', fontSize: '0.85rem', color: 'var(--color-text-primary)', width: '100%' }}>
                <thead>
                  <tr><th style={cell} /><th style={cell}>Title</th><th style={cell}>Track #</th><th style={cell}>Artist</th></tr>
                </thead>
                <tbody>
                  {preview.items.map((row) => {
                    const { current, proposed } = row;
                    const titleChanged = proposed.title !== current.title;
                    const numChanged = numberChanged(current, proposed);
                    const artistChanged = !!proposed.artist && (proposed.artist.libraryArtistId == null || proposed.artist.libraryArtistId !== current.artist?.id);
                    return (
                      <tr key={row.trackId}>
                        <td style={cell}>
                          <input type="checkbox" aria-label={`Apply track ${row.trackId}`} checked={preview.checked.has(row.trackId)} onChange={() => togglePreviewRow(row.trackId)} />
                        </td>
                        <td style={cell}><Diff from={current.title} to={proposed.title} changed={titleChanged} /></td>
                        <td style={cell}><Diff from={current.trackNumber} to={proposed.trackNumber} changed={numChanged} /></td>
                        <td style={cell}>
                          <Diff from={current.artist?.name} to={proposed.artist?.name} changed={artistChanged} />
                          {artistChanged && proposed.artist.libraryArtistId == null && <em style={{ color: 'var(--color-text-muted)' }}> (new artist)</em>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {preview.skipped.length > 0 && (
            <div style={{ marginTop: '0.75rem', fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>
              <strong>Skipped</strong>
              <ul style={{ margin: '0.25rem 0 0 1.25rem' }}>
                {preview.skipped.map((s) => <li key={s.trackId}>Track {s.trackId}: {s.reason}</li>)}
              </ul>
            </div>
          )}
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
            <button disabled={busy || applyItems.length === 0} onClick={runApply} style={btn('#16a34a', busy || applyItems.length === 0)}>
              Apply {applyItems.length} change{applyItems.length === 1 ? '' : 's'}
            </button>
            <button disabled={busy} onClick={() => setPreview(null)} style={btn('var(--color-text-muted)', busy)}>Close</button>
          </div>
        </div>
      )}

      {loading && !data ? <Loading message="Loading tracks" /> : error ? <Retry message={error.message} onRetry={reload} /> : (
        <div style={cardStyle}>
          {rows.length === 0 ? (
            <p style={{ color: 'var(--color-text-muted)' }}>No tracks match.</p>
          ) : (
            <div style={scrollBox}>
              <table style={{ borderCollapse: 'collapse', fontSize: '0.85rem', color: 'var(--color-text-primary)', width: '100%' }}>
                <thead>
                  <tr>
                    <th style={cell}><input type="checkbox" aria-label="Select all on this page" checked={allOnPage} onChange={toggleAllOnPage} /></th>
                    <th style={cell}>Title</th><th style={cell}>Artist</th><th style={cell}>Album</th><th style={cell}>#</th><th style={cell}>MBID</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id}>
                      <td style={cell}><input type="checkbox" aria-label={`Select track ${t.id}`} checked={selected.has(t.id)} onChange={() => toggleOne(t.id)} /></td>
                      <td style={cell}>
                        <Link to={`/admin/track/${t.id}`}>{t.title?.trim() ? t.title : <em>(no title)</em>}</Link>
                      </td>
                      <td style={cell}>{t.artist_name?.trim() ? t.artist_name : <em>(no artist)</em>}</td>
                      <td style={cell}>{t.album_title ?? '—'}</td>
                      <td style={cell}>{t.track_number ?? '—'}</td>
                      <td style={cell}>{t.has_mbid ? 'Yes' : 'No'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <Pagination page={page} totalPages={pagination?.totalPages} onPageChange={(p) => { setPage(p); window.scrollTo(0, 0); }} />
    </div>
  );
}

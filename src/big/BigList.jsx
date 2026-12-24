// A titled, scrolling list of large rows (Favorites and Recent).
import BigRow from './BigRow';

const BigList = ({ title, rows, loading, error, message, busyKey, onRetry, onPick, onClose, onExit }) => (
  <div className="big-list">
    <div className="big-bar">
      <button type="button" className="big-bar-button" onClick={onExit}>Exit</button>
      <div className="big-status" role="status">
        <div className="big-list-title">{title}</div>
        {message && <div className="big-note">{message}</div>}
      </div>
      <button type="button" className="big-bar-button" onClick={onClose}>Back</button>
    </div>
    <div className="big-scroll">
      {loading && !rows.length && <p className="big-empty">Loading…</p>}
      {error && (
        <button type="button" className="big-row" onClick={onRetry}>
          <span className="big-row-title">Couldn’t load. Tap to retry</span>
        </button>
      )}
      {!loading && !error && !rows.length && <p className="big-empty">Nothing here yet.</p>}
      {rows.map((row) => (
        <BigRow
          key={row.key}
          title={row.title}
          subtitle={row.subtitle}
          busy={busyKey === row.key}
          onClick={() => onPick(row.target)}
        />
      ))}
    </div>
  </div>
);

export default BigList;

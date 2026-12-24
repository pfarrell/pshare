// One large result row. An empty slot keeps the rows below it from moving.
const BigRow = ({ title, subtitle, busy, onClick }) => {
  if (!title) return <div className="big-row big-row-empty" />;
  return (
    <button type="button" className="big-row" onClick={onClick}>
      <span className="big-row-title">{title}</span>
      {(busy || subtitle) && <span className="big-row-subtitle">{busy ? 'Loading…' : subtitle}</span>}
    </button>
  );
};

export default BigRow;

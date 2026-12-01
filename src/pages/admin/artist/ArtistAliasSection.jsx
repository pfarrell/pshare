// src/pages/admin/artist/ArtistAliasSection.jsx
import { useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { apiService } from '../../../services/api';
import { getErrorMessage } from '../../../utils/errors';
import { useEntitySearch } from '../../../hooks/useEntitySearch';
import AdminPanel from '../../../components/admin/AdminPanel';
import EntitySearchPicker from '../../../components/admin/EntitySearchPicker';

const labelStyle = { fontWeight: 600, marginBottom: '0.5rem' };

// Links aliases from either side. One level only: the server rejects chains
// with a 400 whose message names the offending artist; we surface it as a toast.
const ArtistAliasSection = ({ artistId: artistIdProp, aliasOf = null, aliases = [], onChanged }) => {
  // The route param arrives as a string; the API requires integers.
  const artistId = Number(artistIdProp);
  const notSelf = (found) => found.filter((a) => String(a.id) !== String(artistId));
  const mainSearch = useEntitySearch('artist-admin', { filterResults: notSelf });
  const aliasSearch = useEntitySearch('artist-admin', { filterResults: notSelf });
  const hasAliases = aliases.length > 0;
  // Pickers open on demand so their Search buttons don't crowd the page.
  const [openPicker, setOpenPicker] = useState(null);

  const apply = async (targetId, mainId, search, failMessage) => {
    try {
      await apiService.setArtistAliasOf(targetId, mainId);
    } catch (error) {
      toast.error(getErrorMessage(error, failMessage));
      return;
    }
    search?.reset();
    setOpenPicker(null);
    // The save succeeded; a failed refresh must not read as a failed save.
    try {
      await onChanged?.();
    } catch (error) {
      console.error('Error refreshing aliases:', error);
    }
  };

  const renderItem = (item) => (
    <>
      <span style={{ fontWeight: 500 }}>{item.name}</span>
      <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', marginLeft: '0.5rem' }}>ID {item.id}</span>
    </>
  );

  return (
    <AdminPanel tone="relations" title="Aliases">
      {aliasOf && (
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.75rem' }}>
          <span>Alias of:</span>
          <Link to={`/admin/artist/${aliasOf.id}`}>{aliasOf.name}</Link>
          <button type="button" className="btn btn-muted btn-sm" onClick={() => apply(artistId, null, null, 'Failed to clear alias')}>Clear</button>
        </div>
      )}

      {!aliasOf && !hasAliases && (
        <div style={{ marginBottom: '0.75rem' }}>
          <div style={labelStyle}>Alias of</div>
          {openPicker !== 'main' ? (
            <button type="button" className="btn btn-success-strong btn-sm" onClick={() => setOpenPicker('main')}>Set main artist</button>
          ) : (
            <EntitySearchPicker
              search={mainSearch}
              tone="relations"
              placeholder="Search for the main artist..."
              renderItem={renderItem}
              onPick={(item) => apply(artistId, item.id, mainSearch, 'Failed to set alias')}
            />
          )}
        </div>
      )}

      {!aliasOf && (
        <div>
          <div style={labelStyle}>Aliases</div>
          {hasAliases && (
            <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 0.75rem 0' }}>
              {aliases.map((alias) => (
                <li key={alias.id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.25rem' }}>
                  <Link to={`/admin/artist/${alias.id}`}>{alias.name}</Link>
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => apply(alias.id, null, null, 'Failed to remove alias')}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          {openPicker !== 'alias' ? (
            <button type="button" className="btn btn-success-strong btn-sm" onClick={() => setOpenPicker('alias')}>+ Add alias</button>
          ) : (
            <EntitySearchPicker
              search={aliasSearch}
              tone="relations"
              placeholder="Search for an artist to add as an alias..."
              renderItem={renderItem}
              onPick={(item) => apply(item.id, artistId, aliasSearch, 'Failed to add alias')}
            />
          )}
        </div>
      )}
    </AdminPanel>
  );
};

export default ArtistAliasSection;

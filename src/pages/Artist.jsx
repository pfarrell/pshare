// src/pages/Artist.jsx
import { Fragment, useEffect, useState } from 'react';
import ImageLightbox from '../components/ImageLightbox';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { apiService } from '../services/api';
import { getAlbumYear } from '../utils/formatters';
import { useAuthStore } from '../stores/authStore';
import { usePlayerStore } from '../stores/playerStore';
import AlbumCard from '../components/AlbumCard';
import Track from '../components/Track';
import AboutSection from '../components/AboutSection';
import Loading from '../components/Loading';
import Retry from '../components/Retry';
import PageError from '../components/PageError';
import TagsSection from '../components/TagsSection';
import ExternalLinks from '../components/ExternalLinks';
import PlayActionsMenu from '../components/PlayActionsMenu';
import ContextMenu from '../components/ContextMenu';
import CardGrid from '../components/CardGrid';
import { useContextMenu } from '../hooks/useContextMenu';
import { useOvertoneAction } from '../hooks/useOvertoneAction';
import { useFetch } from '../hooks/useFetch';
import { useEntityHeaderActions } from '../hooks/useEntityHeaderActions';
import { useIsMobile } from '../hooks/useIsMobile';
import { useQueueActions } from '../hooks/useQueueActions';
import SpotifyAlbumCard from '../components/SpotifyAlbumCard';
import { SpotifyTrackRow } from '../components/SpotifyResults';
import { useSpotifyArtistCatalog } from '../player/spotify/useSpotifyArtistAlbums';
import { useShowSpotify } from '../player/spotify/useShowSpotify';
import { isSpotifyTrack, toSpotifyQueueTrack } from '../utils/trackSource';
import { mergeArtistAlbums, sortByRecentlyAdded } from '../utils/mergeArtistAlbums';
import { useArtistAlbumSortStore } from '../stores/artistAlbumSortStore';
import AlbumSortToggle from '../components/AlbumSortToggle';
import { useSummaryRetry } from '../hooks/useSummaryRetry';

const Artist = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { isAdmin, isAuthenticated } = useAuthStore();
  const addTracks = usePlayerStore((s) => s.addTracks);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const { data: artistData, loading, error } = useFetch(
    () => apiService.getArtist(id).then((response) => response.data),
    [id]
  );
  // The page response gives up on a slow Wikipedia after ~1s; ask again if it came back without a summary.
  const summary = useSummaryRetry(
    artistData?.summary,
    () => apiService.getArtistSummary(id).then((response) => response.data.summary),
    { loaded: !loading && !!artistData, key: id }
  );
  const queue = useQueueActions(
    () => apiService.getRandomScopeTracks('artist', artistData.artist.id).then((response) => response.data.tracks),
    { queueSource: artistData?.artist ? { type: 'artist', id: artistData.artist.id } : undefined, errorLabel: 'Failed to play artist' }
  );
  // "Play Top Songs": the artist's popular tracks. Same play behaviour as Play, but no
  // queueSource, so it doesn't turn on artist-scope shuffle top-ups.
  const topQueue = useQueueActions(
    () => apiService.getTopArtistTracks(artistData.artist.id).then((response) => response.data.tracks),
    { errorLabel: 'Failed to play top songs' }
  );
  // An alias has no page of its own: send it to its main artist (unless ?redirect=no).
  // useFetch keeps the previous id's data until the new fetch starts; only trust data for this id.
  const dataIsForThisId = Number(artistData?.artist?.id) === Number(id);
  const aliasOf = dataIsForThisId ? artistData?.alias_of ?? null : null;
  const redirecting = !!aliasOf && searchParams.get('redirect') !== 'no';
  useEffect(() => {
    if (redirecting) navigate(`/artist/${aliasOf.id}?from=${id}`, { replace: true });
  }, [redirecting, aliasOf?.id, id, navigate]);
  const [showAllSimilar, setShowAllSimilar] = useState(false);
  const isMobile = useIsMobile();
  const [showArtistModal, setShowArtistModal] = useState(false);
  const { overflowAction: overtoneAction, modal: overtoneModal } = useOvertoneAction(artistData?.artist?.musicbrainz_id);
  const showSpotify = useShowSpotify();
  const albumSort = useArtistAlbumSortStore((s) => s.sort);
  // #72: what Spotify has for this artist (empty unless this session can play Spotify):
  // albums the library doesn't own, or, for an artist not on Spotify, the tracks they guest on.
  const { albums: spotifyAlbums, hasOwnReleases: onSpotify, guestTracks } = useSpotifyArtistCatalog(showSpotify && !redirecting ? artistData?.artist?.id ?? null : null);
  const { actions: headerActions, shouldIgnore } = useEntityHeaderActions({
    kind: 'artist',
    entity: artistData?.artist ?? null,
    canEdit: isAdmin,
    isAuthenticated,
    overtoneAction,
    share: artistData?.artist ? { title: artistData.artist.name, text: artistData.artist.name } : null,
  });
  const ctxMenu = useContextMenu({ shouldIgnore });

  const handleAlbumClick = (album) => {
    navigate(`/album/${album.id}`);
  };

  if (loading) {
    return (
      <Loading message="Loading artist"/>
    );
  }

  if (!error && (redirecting || (artistData?.artist && !dataIsForThisId))) {
    return <Loading message="Loading artist"/>;
  }

  if (error || !artistData || !artistData.artist) {
    return <PageError message={error ? 'Failed to load artist' : 'Artist not found'} />;
  }

  const { artist, albums, singles, appears_on, performances, related_artists, members, group_albums, similar_artists } = artistData;
  const aliases = Array.isArray(artistData.aliases) ? artistData.aliases : [];
  const aliasIds = new Set(aliases.map((a) => a.id));
  const fromAlias = aliases.find((a) => String(a.id) === searchParams.get('from'));
  const releaseOrder = mergeArtistAlbums(albums, spotifyAlbums);
  const mergedAlbums = albumSort === 'added' ? sortByRecentlyAdded(releaseOrder) : releaseOrder;

  const handlePlaySingles = () => {
    if (singles?.length) {
      addTracks(singles, false, { flashActivity: true }); // store auto-starts playback if idle
    }
  };

  return (
    <div style={{ padding: '.5rem', maxWidth: '1400px', margin: '0 auto' }}>
      {/* Artist Header */}
      <div className='media-page-header' {...ctxMenu.triggerProps}>
        {/* Artist Image */}
        <div style={{ flexShrink: 0 }}>
          <img
            src={apiService.getImageUrl(artist.image_path, 'artist_page')}
            alt={artist.name}
            className='full-image'
            onClick={() => setShowArtistModal(true)}
            style={{ cursor: 'zoom-in' }}
            onError={(e) => {
              console.log(`Failed to load artist image: ${e.target.src}`);
            }}
          />
        </div>
        {showArtistModal && (
          <ImageLightbox
            imageUrl={apiService.getImageUrl(artist.image_path, 'artist_page')}
            alt={artist.name}
            title={artist.name}
            onClose={() => setShowArtistModal(false)}
          />
        )}
        
        {/* Artist Info */}
        <div style={{ flex: 1 }}>
          <div className="artist-header-title-row" style={{ marginBottom: '1rem' }}>
            <h1 style={{ fontSize: '2.5rem', fontWeight: 'bold', margin: 0, color: 'var(--color-text-primary)' }}>
              {artist.name}
            </h1>

            <div className="artist-header-actions" style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
              <PlayActionsMenu
                onPlay={(albums?.length > 0 || singles?.length > 0) ? queue.play : undefined}
                onPlayNext={queue.playNext}
                onAddToQueue={queue.addToQueue}
                disabled={queue.loading}
                overflowActions={artistData.has_popular_tracks
                  ? [{ key: 'play-top', icon: '⭐', label: 'Play Top Songs', onClick: topQueue.play }, ...headerActions]
                  : headerActions}
              />
              {overtoneModal}
            </div>
          </div>

          <AboutSection
            heading="About this artist"
            summary={summary}
          />

          {fromAlias && (
            <p style={{ fontSize: '0.95rem', margin: '0.5rem 0 0 0', color: 'var(--color-text-muted)' }}>
              (Redirected from{' '}
              <Link to={`/artist/${fromAlias.id}?redirect=no`} style={{ color: '#3b82f6' }}>{fromAlias.name}</Link>)
            </p>
          )}

          {aliasOf && (
            <p style={{ fontSize: '0.95rem', margin: '0.5rem 0 0 0', color: 'var(--color-text-muted)' }}>
              <Link to={`/artist/${aliasOf.id}`} style={{ color: '#3b82f6' }}>Alias of {aliasOf.name} →</Link>
            </p>
          )}

          {aliases.length > 0 && (
            <p style={{ fontSize: '0.95rem', margin: '0.5rem 0 0 0', color: 'var(--color-text-muted)' }}>
              Also recorded as:{' '}
              {aliases.map((a, i) => (
                <span key={a.id}>
                  {i > 0 && ', '}
                  <Link to={`/artist/${a.id}?redirect=no`} style={{ color: '#3b82f6' }}>{a.name}</Link>
                </span>
              ))}
            </p>
          )}

          {members && members.length > 0 && (
            <p style={{ fontSize: '0.95rem', margin: '0.5rem 0 0 0', color: 'var(--color-text-muted)' }}>
              Members:{' '}
              {members.map((m, i) => (
                <span key={m.id}>
                  {i > 0 && ' · '}
                  <span
                    style={{ color: '#3b82f6', cursor: 'pointer' }}
                    onClick={() => navigate(`/artist/${m.id}`)}
                  >
                    {m.name}
                  </span>
                </span>
              ))}
            </p>
          )}

          {related_artists && related_artists.length > 0 && (
            <p style={{ fontSize: '0.95rem', margin: '0.5rem 0 0 0', color: 'var(--color-text-muted)' }}>
              Related artists:{' '}
              {related_artists.map((ra, i) => (
                <span key={ra.id}>
                  {i > 0 && ' · '}
                  <span
                    style={{ color: '#3b82f6', cursor: 'pointer' }}
                    onClick={() => navigate(`/artist/${ra.id}`)}
                  >
                    {ra.name}
                  </span>
                </span>
              ))}
            </p>
          )}

          {similar_artists && similar_artists.length > 0 && (() => {
            const cap = isMobile ? 3 : 10;
            const expandedCap = 25;
            const displayed = showAllSimilar
              ? similar_artists.slice(0, expandedCap)
              : similar_artists.slice(0, cap);
            const hasMore = !showAllSimilar && similar_artists.length > cap;
            return (
              <p style={{ fontSize: '0.95rem', margin: '0.5rem 0 0 0', color: 'var(--color-text-muted)' }}>
                Similar artists:{' '}
                {displayed.map((sa, i) => (
                  <span key={sa.id}>
                    {i > 0 && ' · '}
                    {sa.has_tracks ? (
                      <span
                        style={{ color: '#3b82f6', cursor: 'pointer' }}
                        onClick={() => navigate(`/artist/${sa.id}`)}
                      >
                        {sa.name}
                      </span>
                    ) : (
                      <span>{sa.name}</span>
                    )}
                  </span>
                ))}
                {hasMore && !showAllSimilar && (
                  <span
                    style={{ color: '#3b82f6', cursor: 'pointer', marginLeft: '0.5rem' }}
                    onClick={() => setShowAllSimilar(true)}
                  >
                    {' '}+{Math.min(similar_artists.length, expandedCap) - cap} more
                  </span>
                )}
                {showAllSimilar && (
                  <span
                    style={{ color: '#3b82f6', cursor: 'pointer', marginLeft: '0.5rem' }}
                    onClick={() => setShowAllSimilar(false)}
                  >
                    {' '}show less
                  </span>
                )}
              </p>
            );
          })()}

        </div>
      </div>

      <ContextMenu
        open={ctxMenu.open}
        position={ctxMenu.position}
        onDismiss={ctxMenu.dismiss}
        onSwallowTouch={ctxMenu.swallowTouch}
        onClose={ctxMenu.close}
        actions={headerActions}
        testId="artist-header-menu-backdrop"
      />

      {/* Albums Grid */}
      {/* #72: Spotify albums are merged in by year; local-only sessions see exactly the local list. */}
      {mergedAlbums.length > 1 && (
        <div className="artist-album-sort" style={{ display: 'flex', justifyContent: 'flex-end', margin: '0 0 0.5rem' }}>
          <AlbumSortToggle />
        </div>
      )}
      {mergedAlbums.length > 0 && (
        <div className="artist-grid" style={{ minHeight: 'auto' }}>
          <CardGrid>
            {mergedAlbums.map((entry, i) => {
              const year = (e) => (e.kind === 'local' ? getAlbumYear(e.album.release_year) : e.album.releaseYear)
              const showDivider = albumSort === 'release' && i > 0 && !!year(mergedAlbums[i - 1]) && !year(entry)
              const { album } = entry
              return (
                <Fragment key={`${entry.kind}-${album.id}`}>
                  {showDivider && <div className="album-year-divider" />}
                  {entry.kind === 'spotify' ? (
                    <SpotifyAlbumCard album={album} localArtistId={artist.id} />
                  ) : (
                    <AlbumCard
                      album={album}
                      artist={album.artist}
                      imageUrl={apiService.getImageUrl(album.image_path, 'album_small')}
                      onClick={handleAlbumClick}
                      hideArtist={album.artist?.id === artist.id || aliasIds.has(album.artist?.id)}
                      creditAs={aliasIds.has(album.artist?.id) ? album.artist.name : undefined}
                    />
                  )}
                </Fragment>
              )
            })}
          </CardGrid>
        </div>
      )}

      {/* #72: Spotify found the artist but lists nothing of their own (some artists have pulled their catalogue). */}
      {onSpotify === false && (
        <div className="spotify-not-on" style={{ marginTop: '1rem' }}>
          <p style={{ color: 'var(--color-text-muted)', margin: '0 0 0.75rem 0' }}>
            {artist.name}&apos;s own releases aren&apos;t on Spotify.
          </p>
          {guestTracks.length > 0 && (
            <>
              <h2 style={{ fontSize: '1.125rem', fontWeight: 'bold', margin: '0 0 0.75rem 0', color: 'var(--color-text-primary)' }}>
                Appears on Spotify
              </h2>
              <div className="track-list">
                {guestTracks.map((item, index) => {
                  // Mobile keeps the Spotify link-out row; so does an item with no uri.
                  const queueEntry = isMobile ? null : toSpotifyQueueTrack(item);
                  if (!queueEntry) return <SpotifyTrackRow key={`spotify-${item.id ?? index}`} item={item} canPlay />;
                  return (
                    <Track
                      key={`spotify-${queueEntry.uri}`}
                      track={queueEntry}
                      index={index}
                      trackCount={guestTracks.length}
                      layout="row"
                      externalUrl={item.externalUrl}
                      playable
                      isPlaying={isSpotifyTrack(currentTrack) && currentTrack.uri === queueEntry.uri}
                    />
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* Group Discographies */}
      {group_albums && group_albums.length > 0 && group_albums.map(({ group, albums: groupAlbums }) => (
        <div className="artist-grid" style={{ minHeight: 'auto' }} key={`group-${group.id}`}>
          <h2
            style={{ fontSize: '1.125rem', fontWeight: 'bold', margin: '0.75rem 0 0.75rem 0', color: 'var(--color-text-primary)', cursor: 'pointer' }}
            onClick={() => navigate(`/artist/${group.id}`)}
          >
            With {group.name}
          </h2>
          <CardGrid>
            {groupAlbums.map((album) => {
              const imageUrl = apiService.getImageUrl(album.image_path, 'album_small')
              return (
                <AlbumCard
                  key={`group-${group.id}-${album.id}`}
                  album={album}
                  artist={album.artist}
                  imageUrl={imageUrl}
                  onClick={handleAlbumClick}
                  hideArtist
                />
              )
            })}
          </CardGrid>
        </div>
      ))}

      {/* Singles */}
      {singles && singles.length > 0 && (
        <div style={{ marginTop: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '0.75rem' }}>
            <h2 style={{ fontSize: '1.125rem', fontWeight: 'bold', margin: 0, color: 'var(--color-text-primary)' }}>
              Singles
            </h2>
            <button
              className="play-oval-toggle"
              onClick={handlePlaySingles}
              style={{ fontSize: '0.875rem' }}
            >
              ▶ Play All
            </button>
          </div>
          <div style={{
            backgroundColor: 'var(--color-bg-surface)',
            borderRadius: '8px',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
            overflowX: 'hidden',
          }}>
            {singles.map((track, index) => (
              <Track
                key={track.id}
                track={track}
                index={index}
                trackCount={singles.length}
                layout="row"
                isPlaying={currentTrack?.id === track.id}
                showEdit={isAdmin}
              />
            ))}
          </div>
        </div>
      )}

      {/* Appears On */}
      {appears_on && appears_on.length > 0 && (
        <div className="artist-grid" style={{ minHeight: 'auto' }}>
          <h2 style={{ fontSize: '1.125rem', fontWeight: 'bold', margin: '0.75rem 0 0.75rem 0', color: 'var(--color-text-primary)' }}>
            Appears On
          </h2>
          <CardGrid>
            {appears_on.map((album) => {
              const imageUrl = apiService.getImageUrl(album.image_path, 'album_small')
              return (
                <AlbumCard
                  key={`appears-${album.id}`}
                  album={album}
                  artist={album.artist}
                  imageUrl={imageUrl}
                  onClick={handleAlbumClick}
                />
              )
            })}
          </CardGrid>
        </div>
      )}

      {/* Performances */}
      {performances && performances.length > 0 && (
        <div className="artist-grid" style={{ minHeight: 'auto' }}>
          <h2 style={{ fontSize: '1.125rem', fontWeight: 'bold', margin: '0.75rem 0 0.75rem 0', color: 'var(--color-text-primary)' }}>
            Performances
          </h2>
          <CardGrid>
            {performances.map((album) => {
              const imageUrl = apiService.getImageUrl(album.image_path, 'album_small')
              return (
                <AlbumCard
                  key={`performance-${album.id}`}
                  album={album}
                  artist={album.artist}
                  imageUrl={imageUrl}
                  onClick={handleAlbumClick}
                />
              )
            })}
          </CardGrid>
        </div>
      )}

      <ExternalLinks entityType="artist" entityId={parseInt(id)} />
      <TagsSection entityType="artist" entityId={parseInt(id)} isLoggedIn={isAdmin} />
    </div>
  );
};

export default Artist;

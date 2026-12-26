// Big Buttons mode (#90 prototype): a few very large buttons for short glances.
// Portaled to <body> as a fixed overlay above the header and footer, which stay
// mounted underneath so playback is never interrupted.
import { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { usePlayerStore } from '../stores/playerStore';
import { apiService } from '../services/api';
import { EXIT_GUARD_MS, TILES, TILE_COLUMNS } from '../big/bigConfig';
import { fetchTracks, playTracks } from '../big/playNow';
import { useWakeLock } from '../big/useWakeLock';
import BigSearch from '../big/BigSearch';
import { useBigSearchStore } from '../big/bigSearchStore';
import BigFavorites from '../big/BigFavorites';
import BigRecent from '../big/BigRecent';

const BigButtons = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const queueEmpty = usePlayerStore((s) => s.playlist.length === 0);
  const [view, setView] = useState('home');
  const [busyKey, setBusyKey] = useState(null);
  const [message, setMessage] = useState('');
  // Only the latest tap may start playing, however slowly earlier ones load.
  const latestPlay = useRef(0);
  const viewVisit = useRef(0);
  // When a screen last returned to the tiles; never, on first opening.
  const returnedHome = useRef(-Infinity);

  useWakeLock();

  const show = (next) => {
    viewVisit.current += 1;
    if (next === 'home') returnedHome.current = performance.now();
    setMessage('');
    setView(next);
  };

  const exit = useCallback(() => {
    latestPlay.current += 1;
    // 'default' means this was the first page loaded: nothing to go back to.
    if (location.key === 'default') navigate('/');
    else navigate(-1);
  }, [location.key, navigate]);

  // Back sits where Exit does, so the second tap of a double tap lands here.
  const tapExit = () => {
    if (performance.now() - returnedHome.current < EXIT_GUARD_MS) return;
    exit();
  };

  const play = async (target) => {
    // Still inside the tap: playback starts after a request, by which time iOS
    // no longer counts it as a user gesture.
    usePlayerStore.getState().unlockForGesture();
    latestPlay.current += 1;
    const attempt = latestPlay.current;
    const visit = viewVisit.current;
    setMessage('');
    setBusyKey(`${target.kind}:${target.id}`);
    try {
      const tracks = await fetchTracks(target);
      if (attempt !== latestPlay.current) return;
      if (!tracks?.length) {
        setMessage('Nothing to play there');
        return;
      }
      playTracks(target, tracks);
      // Don't pull the user off a screen they moved to while it loaded.
      if (visit === viewVisit.current) show('home');
    } catch (error) {
      console.error('Failed to play:', error);
      if (attempt !== latestPlay.current) return;
      setMessage('Couldn’t play that');
    } finally {
      if (attempt === latestPlay.current) setBusyKey(null);
    }
  };

  const openSearch = () => {
    useBigSearchStore.getState().reset();
    show('search');
  };

  const tiles = {
    playPause: {
      icon: isPlaying ? '⏸' : '▶',
      label: isPlaying ? 'Pause' : 'Play',
      // Anything still sounding must stay pausable.
      disabled: queueEmpty && !isPlaying,
      onClick: () => usePlayerStore.getState().togglePlayPause(),
    },
    back: {
      icon: '⏮',
      label: 'Back',
      disabled: queueEmpty,
      onClick: () => usePlayerStore.getState().playPrev(),
    },
    next: {
      icon: '⏭',
      label: 'Next',
      disabled: queueEmpty,
      onClick: () => usePlayerStore.getState().playNext({ manual: true }),
    },
    search: { icon: '🔍', label: 'Search', onClick: openSearch },
    favorites: { icon: '★', label: 'Favorites', onClick: () => show('favorites') },
    recent: { icon: '🕘', label: 'Recent', onClick: () => show('recent') },
  };

  const shared = { busyKey, message, onEdit: () => setMessage(''), onPick: play, onClose: () => show('home') };
  const artUrl = currentTrack?.image_path
    ? apiService.getImageUrl(currentTrack.image_path, 'album_small')
    : (currentTrack?.imageUrl ?? null);

  return createPortal(
    <div className="big-mode">
      {view === 'search' && <BigSearch {...shared} />}
      {view === 'favorites' && <BigFavorites {...shared} />}
      {view === 'recent' && <BigRecent {...shared} />}
      {view === 'home' && (
        <div className="big-home">
          <div className="big-now">
            {artUrl && <img className="big-art" src={artUrl} alt="" />}
            <div className="big-track">
              {currentTrack ? (
                <>
                  <div className="big-title">{currentTrack.title ?? ''}</div>
                  <div className="big-artist">{currentTrack.artist?.name ?? ''}</div>
                </>
              ) : (
                <div className="big-title">Nothing playing</div>
              )}
              <div className="big-note" role="status">{message}</div>
            </div>
            <button type="button" className="big-bar-button" onClick={tapExit}>Exit</button>
          </div>
          <div className="big-tiles" style={{ gridTemplateColumns: `repeat(${TILE_COLUMNS}, 1fr)` }}>
            {TILES.map((id) => (
              <button type="button" key={id} className="big-tile" disabled={tiles[id].disabled} onClick={tiles[id].onClick}>
                <span className="big-tile-icon" aria-hidden="true">{tiles[id].icon}</span>
                <span>{tiles[id].label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
};

export default BigButtons;

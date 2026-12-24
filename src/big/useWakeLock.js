import { useEffect } from 'react';

// Keeps the screen on where the browser allows it (secure contexts only). iOS
// releases a wake lock whenever the page is hidden, so it is requested again
// each time the page becomes visible.
export const useWakeLock = () => {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return undefined;
    let lock = null;
    let cancelled = false;
    const release = (held) => held?.release()?.catch?.(() => {});
    const acquire = async () => {
      try {
        const next = await navigator.wakeLock.request('screen');
        if (cancelled) release(next);
        else lock = next;
      } catch (error) {
        console.warn('Wake lock failed:', error);
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') acquire();
    };
    acquire();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      release(lock);
    };
  }, []);
};

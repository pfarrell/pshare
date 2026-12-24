import { useEffect, useMemo, useState } from 'react';
import { apiService } from '../services/api';
import { SONG_MAX_TAPS, SONG_MIN_TAPS } from './bigConfig';

const NO_TRACKS = [];

// Songs matching the taps, searched on the server (#96). An answer belongs to
// the one search that asked for it, so any change to the taps, layout, user or
// profile blanks the songs at once and a late answer is never shown.
export const useSongSearch = (taps, ranges, userId, profileId) => {
  const search = useMemo(
    () => (taps.length >= SONG_MIN_TAPS
      ? { chars: taps.slice(0, SONG_MAX_TAPS).map((t) => ranges[t].chars), userId, profileId }
      : null),
    [taps, ranges, userId, profileId],
  );
  const [answer, setAnswer] = useState(null);

  useEffect(() => {
    if (!search) return undefined;
    let superseded = false;
    const settle = (result) => {
      if (!superseded) setAnswer({ search, ...result });
    };
    const run = async () => {
      try {
        const { data } = await apiService.searchKeypad(search.chars, search.profileId);
        if (!Array.isArray(data?.tracks)) throw new Error('GET /search/keypad did not return tracks');
        settle({ tracks: data.tracks });
      } catch (error) {
        console.error('Failed to search songs:', error);
        settle({ failed: true });
      }
    };
    run();
    return () => { superseded = true; };
  }, [search]);

  const current = search && answer?.search === search ? answer : null;
  return {
    tracks: current?.tracks ?? NO_TRACKS,
    failed: !!current?.failed,
    done: !!current && !current.failed,
  };
};

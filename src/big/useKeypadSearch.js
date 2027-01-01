import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiService } from '../services/api';
import { SEARCH_MAX_TAPS, SEARCH_MIN_TAPS } from './bigConfig';

const NONE = [];

// Names and songs matching the taps, searched on the server (#96, #112). An
// answer belongs to the one search that asked for it, so any change to the
// taps or user blanks the results at once and a late answer is never shown.
export const useKeypadSearch = (taps, ranges, userId) => {
  // Bumped by retry, which asks for the same taps again.
  const [attempt, setAttempt] = useState(0);
  const search = useMemo(
    () => (taps.length >= SEARCH_MIN_TAPS
      ? { chars: taps.slice(0, SEARCH_MAX_TAPS).map((t) => ranges[t].chars), userId, attempt }
      : null),
    [taps, ranges, userId, attempt],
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
        const { data } = await apiService.searchKeypad(search.chars);
        if (!Array.isArray(data?.names) || !Array.isArray(data?.tracks)) {
          throw new Error('GET /search/keypad did not return names and tracks');
        }
        settle({ names: data.names, tracks: data.tracks });
      } catch (error) {
        console.error('Failed to search:', error);
        settle({ failed: true });
      }
    };
    run();
    return () => { superseded = true; };
  }, [search]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const current = search && answer?.search === search ? answer : null;
  return {
    names: current?.names ?? NONE,
    tracks: current?.tracks ?? NONE,
    failed: !!current?.failed,
    done: !!current && !current.failed,
    retry,
  };
};

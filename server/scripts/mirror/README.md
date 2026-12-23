# Local MusicBrainz mirror upkeep (#85)

Repo side of keeping the mirror (`musicbrainz` DB on 172.16.1.124:5435) current.

- `src/services/mirrorCheck.ts` — `REQUIRED_MIRROR_TABLES`, the tables pshare and
  Overtone read. A test fails if pshare's mirror code uses a table not listed.
  Overtone's tables were taken from `src/musicbrainz/local-client.ts` there;
  re-grep it when its queries change.
- `check-mirror.ts` — read-only check: `cd server && MUSICBRAINZ_DB=... npx tsx scripts/mirror/check-mirror.ts`.
  Exit 0 ok, 1 missing table or last replication older than 2 days, 2 unreachable.
- `mbslave-sync.service` / `.timer` — example systemd units for the DB host.

## Host setup (by hand, on the DB host)

1. Run the check script; note which tables exist and the `replication_control` state.
2. Get a MetaBrainz replication access token; keep it only in the root-only
   `mbslave.conf` (`[MUSICBRAINZ] token=`), never in git.
3. `mbslave` filters with an *ignore* list (`[TABLES] ignore=`), not an allow
   list: generate it as every mirror table not in `REQUIRED_MIRROR_TABLES`.
   Confirm the installed version supports it; if not, decide between full
   replication (check disk first) and another tool.
4. If the mirror's sequence is older than what MetaBrainz still serves,
   re-import the required tables from the latest full dump, then sync.
5. Install the units, `systemctl enable --now mbslave-sync.timer`, check
   `systemctl list-timers` and `journalctl -u mbslave-sync`.
6. Re-check Overtone's "MusicBrainz Mirror Indexes", then run
   `npm run backfill-mb-tags -- --all` against pshare.

Stop and rethink if replication can't be subset, catch-up needs a schema-version
upgrade, or free disk would drop below 20%.

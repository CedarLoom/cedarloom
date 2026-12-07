# cl-monitor: mishap trends and before and after rates as JSON

## Goal

The mishap log answers two questions as data: which causes cost the most over time, and whether an accepted fix changed anything. A fix that did not lower its cause's Seen rate shows up as a candidate for removal.

## Today

- `mishap.mts list` prints each cause's Seen count, slug and status as text only.
- `/cl-monitor:review` sets `- Status: accepted`, but no date records when, so no one can compare before and after.
- The usage scan (#647) has a JSON output; the mishap log has none.

## Done when

- `/cl-monitor:review` writes the date with each status it sets (`- Status: accepted 2026-12-06`), and `mishap.mts list` reads a status with or without a date.
- `mishap.mts list --json` prints a schema-versioned object: per cause its slug, kind, status, status date, the dates of its Seen lines, and for an `accepted` or `done` cause the Seen count per 7 days in the 28 days before and the 28 days after the accepted date (`null` while fewer than 28 days have passed).
- The JSON holds slugs, kinds, statuses, dates and counts only, never the cause's text or cost line, checked by one test against an allowlist like the one in `scan.mts`.
- One test with a fixture folder: a cause accepted 40 days ago with 4 Seen lines before and 0 after gives rates 1 and 0.
- `plugins/cl-monitor/README.md` names the new flag.

## Not here

The report page that charts this data with the usage scan is #591.

Risk: routine.
Size: S


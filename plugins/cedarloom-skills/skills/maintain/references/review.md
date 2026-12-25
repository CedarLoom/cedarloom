# Review mode

A review judges a whole system as if it were built today: every file and every feature gets a verdict, and nothing is kept for backwards compatibility alone. It changes nothing in any repository and runs no build, test or lint there; a measurement for the `performance` area runs only where it writes nothing into a repository. It writes one report folder outside the repositories: the folder named after `to`, else `<main repository>-review-<date>` in the user's home folder.

## Scope

1. List the repositories: the ones named, else this one. Clone a named repository that is not local into a temporary folder. A local one with uncommitted changes stops the review, as this one does. Note each one's commit.
2. Split each repository into areas: one per component of the Discovery inventory, plus `ci-build-release`, `docs` and `tests`. Every tracked file (`git ls-files`) belongs to one area or sits on the generated and vendored list; a file in neither is a gap to close before the passes start. `performance` owns no files: it reads the hot paths across areas.

## Stance

Greenfield. Each feature and file gets one verdict:

- `keep`: earns its place as it is.
- `simplify`: earns its place, but shorter, faster or with a well-adopted pinned package instead of own code (name the package and the code it lets you delete).
- `merge`: owned twice; name the owner that stays.
- `remove`: not needed anymore, superseded, unused, a legacy shim, compatibility code (refusals of removed keys, redirects of former names, migrations, readers of state older versions left on disk), a dead option, an export nothing imports.
- `fix`: works against its own contract or docs.

A product decision the code cannot settle (a feature with no user yet, an experimental provider) is an owner call: give the facts and both outcomes.

## Area passes

Give each area to a subagent, in parallel, with this brief: the repositories and their paths, the area's files, the stance, the evidence rules below and the area file layout; it changes nothing in any repository. Each one writes only its area file in the report folder, or returns its content for you to write, and returns its top five findings. After the passes, check `git status --porcelain` in each repository again: report a change a subagent made and leave it for the user.

Evidence rules:

- Each finding cites `path:line`, prefixed `<repository>:` outside the main one, read at the cited line.
- "Unused", "dead" or "only used by" carries the whole-repository search, across every repository in scope, that found no other caller.
- Confidence: high (read and searched, or measured), medium (read, not fully traced), low (suspicion).
- Rank: impact on users and maintenance (H, M, L), then effort (S, M, L).
- A clean area says so; it gets no filler findings.

Area file layout: `Summary`; `Files` (every file, or a folder group naming its file count and outliers, with lines, verdict and note); `Features` (feature, where, verdict, why); `Findings` (`<AREA>-<n>` with where, verdict, confidence, rank, evidence, what depends on it, suggested change); `Remove list` (ranked, each item with its dependents).

The pass is done when every area file exists, every tracked file sits in one Files table, and every finding has its line and confidence.

## Verify

Before a finding reaches the summary, reopen its cited lines and rerun its search: each of the top 20, each `remove`, each `fix`, and each finding that moves into the top 20 when another drops out. Give the `remove` findings to a fresh read-only subagent with only the paths, lines and claims, not the reasoning, and ask it to disprove each. Correct or drop what fails, renumber, and record the correction in the area file.

## Report

Write the synthesis files next to the area files:

- `README.md`: the commits reviewed; a summary to accept or reject (verdict counts, the main themes, the owner calls); the top 20 findings ranked, each with `path:line`, verdict, confidence and rank, and which ones Verify rechecked; a table linking each area file, `features.md` and `remove.md`; the limits of the review (what was read only in outline, what was not run).
- `features.md`: verdict counts per area, then every area's Features table.
- `remove.md`: every removal ranked across areas, each with its main files and what depends on it; then each area's Remove list.

The report is finished when the README's top 20 all passed Verify and every area file is linked from it.

## Public summary

Only when the user asks for one: write it to `public-summary.md` in the report folder, from `README.md` and `remove.md`, and state that the full report stays with the owner. It is posted (an issue, a post) only on the user's request. It names no private repository, no local path and no person's private details. A security weakness goes through the project's private reporting channel (`SECURITY.md`), not into the public text; say only that such items exist.

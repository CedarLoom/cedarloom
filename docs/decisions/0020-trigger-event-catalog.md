# 0020: Trigger event catalog

Builds on [0018](0018-declarative-flow-triggers.md): the events a flow trigger fires on come from one catalog in the core, `packages/contracts/src/trigger-events.mts`.

## Context

0018 names three trigger kinds and checks each one's filter in its own code. More events are coming: issue, pull request, CI, release and push events, and query matches in Jira and Linear. The watcher polls each provider and gets no webhooks, so each event costs API calls, and each provider can report only some of them. The app's trigger form showed every filter field for every event.

## Decision

- The catalog maps each event name to its declaration: its category (issues, pull requests, CI, releases, code or schedule), the capability that reports it (`issues`, `repository`, or the watcher's clock for `schedule`), a one-line description, and its filter fields. A filter field has a key, whether it is required, and where its values come from (`labels`: the repository's labels; `branches`: branch names).
- The catalog is the closed list of 0018: `trigger` must name one of its events, and a trigger's filter may hold only the fields its event declares, with each required one set. A field list holds 1 to 50 different names, as in 0018.
- A provider reports an event when its `supportedEvents` lists it. Each provider lists only the events it has a reader for; experimental providers stay experimental.
- `cedarloom triggers events [--json]` prints the catalog for the folder here: each event with whether the configured provider reports it, and the repository's label names for label fields. Validation and the app's trigger form read the catalog, so a new event needs no validation or form code; a new filter key needs a label in the form's messages.
- A layer that changes a trigger's event drops the filter fields the new event does not declare, and `at` unless the new event is `schedule`.
- Each provider reads the events it reports with `triggerEvents(repo, event, filter, since)`, which gives each match with its dedup key, time and subject (an issue, pull request, release, CI run or branch). A state event (`state` in the catalog: a label an issue carries, a query it matches, a pull request whose checks fail or pass or that conflicts, a branch's head commit) matches what holds now, also before the trigger was switched on; any other event matches what happened after `since`. An issue provider other than GitHub's reads one history or comment list per issue updated since; a repository provider reads its pull request, release or CI list a poll. On GitHub each read is one conditional REST request a poll, which the rate limit does not count when nothing changed, but for `pr.reviewed` (one more per pull request updated since) and `branch.pushed` (one per branch); a state event of the issue list costs one list call per label or query, and the check and conflict events read the open pull request list, which is not conditional and counts at each poll.
- A filter field's values say where its names come from: `labels`, `branches`, `logins`, `names`, or `query`, one query in the provider's own language (GitHub's search syntax, a GitLab filter as JSON, Gitea's search text, Azure Boards' WIQL, Jira's JQL, a Linear IssueFilter in JSON). A field with a closed set lists it as `options`, and a trigger may name only those.
- `cedarloom triggers preview <file|->` dry-runs a draft trigger through the same reader: what a state event matches now, what any other event matched in the last 7 days, or a schedule's next time. The app's trigger form shows it as the draft changes.

## Consequences

- Adding an event is one catalog entry, a reader in each provider that reports it, and that provider's `supportedEvents`.
- The `--json` documents of `triggers list`, `test` and `run` name events from the catalog.

## Rejected options

- **Filter rules per event in the validator.** Each new event would need validation and form code, and the two could drift.
- **Events declared by each provider.** A misspelt event would pass in one provider and fail in another; the catalog keeps one name per event across providers.

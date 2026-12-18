# 0019: Trigger event catalog

Builds on [0018](0018-declarative-flow-triggers.md): the events a flow trigger fires on come from one catalog in the core, `plugins/cedarloom/core/trigger-events.mts`.

## Context

0018 names three trigger kinds and checks each one's filter in its own code. More events are coming: issue, pull request, CI, release and push events, and query matches in Jira and Linear. The watcher polls each provider and gets no webhooks, so each event costs API calls, and each provider can report only some of them. The app's trigger form showed every filter field for every event.

## Decision

- The catalog maps each event name to its declaration: its category (issues, pull requests, CI, releases, code or schedule), the capability that reports it (`issues`, `repository`, or the watcher's clock for `schedule`), a one-line description, and its filter fields. A filter field has a key, whether it is required, and where its values come from (`labels`: the repository's labels; `branches`: branch names).
- The catalog is the closed list of 0018: `trigger` must name one of its events, and a trigger's filter may hold only the fields its event declares, with each required one set. A field list holds 1 to 50 different names, as in 0018.
- A provider reports an event when its `supportedEvents` lists it. Each provider lists only the events it has a reader for; experimental providers stay experimental.
- `cedarloom triggers events [--json]` prints the catalog for the folder here: each event with whether the configured provider reports it, and the repository's label names for label fields. Validation reads the catalog, so a new event needs no validation code; the app's trigger form and the skills are to read `triggers events`; until they do, a new event still needs form code.
- A layer that changes a trigger's event drops the filter fields the new event does not declare, and `at` unless the new event is `schedule`.

## Consequences

- Adding an event is one catalog entry, a reader in each provider that reports it, and that provider's `supportedEvents`.
- The `--json` documents of `triggers list`, `test` and `run` name events from the catalog.

## Rejected options

- **Filter rules per event in the validator.** Each new event would need validation and form code, and the two could drift.
- **Events declared by each provider.** A misspelt event would pass in one provider and fail in another; the catalog keeps one name per event across providers.

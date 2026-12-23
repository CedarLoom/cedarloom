# 0021: One attention state for every entry that asks for the owner

The app shows entries that ask for the owner in several places: the problems and the items that wait on Home, in the Inbox and in the bell's drawer, and the mishaps, proposals and choices made for you in Kaizen. Each entry follows the same states, kept in one store behind the `cedarloom` command.

## Context

An entry stays on Home, in the bell's count and in its list until its cause goes away, even once the owner has read it or acted on it elsewhere. The owner cannot set one aside, and each view would need its own way to do so. The Orca panel and `cedarloom status` read the `cedarloom` command, not the app.

## Decision

- An entry is in one of three states:
  - **new**: it shows on Home, counts in the bell and the badges, and shows in its list.
  - **seen**: it leaves Home, the bell and the badges, and stays in its list.
  - **resolved**: it leaves its list too, and a filter of the list shows it. A problem, a waiting item or a mishap resolves as Dismissed, a choice made for you or a proposal as Approved.
  - Restore takes a seen or resolved entry back to new.
- An entry has an id, its kind and then its subject where it has one, such as `task-gave-up:owner/repo#12`, `mishap:<slug>` or `choice:<task>@<time>`, and the time of its latest event where it has one: a task's end, a poll, a mishap's latest place, a choice's time, an owner step's newest question or label. A mark keeps the time of the event it marks and holds while the entry's event is no newer than it; one without that time holds while the event is no newer than the mark. An entry that recurs, such as a task that gives up again, comes back as new.
- `attention.json` in the watcher's state folder keeps each mark: the id, `seen` or `resolved`, when it was set and the time of the event it marks, where the entry has one. `cedarloom attention list | seen | resolve | restore` reads and edits it, several ids in one call for the bulk actions, under the same lock as the watcher's other files the command edits. A mark older than 90 days is dropped on the next edit.
- A proposal's resolved state stays in `proposals.jsonl`, which already decides what the backlog proposes again: filed shows as Approved, dismissed as Dismissed, and Restore undismisses it. Only its seen mark goes to `attention.json`, and `cedarloom attention resolve` refuses a proposal.
- The `cedarloom` command keeps the marks and never computes the entries: each view computes its own entries from the reads it already has and applies the marks. `cedarloom status` prints how many marks are seen and resolved.
- Marking, restoring and showing resolved entries never move the rest of the page: an entry marked in place keeps its slot until the view opens again, and the filter keeps its line while it has nothing to show.

## Consequences

- The app, the Orca panel and any script read the same marks through `cedarloom attention list --json`, a document of the [JSON contract](../../cli/README.md#json-contract).
- An owner step the watcher left in its notes has the time of its note, and the watcher writes its notes anew once it restarts: a step still open then is new again.
- An entry without an event time, such as a failed setup check or a merge step without the needs-human label, keeps its mark until it is restored, though its cause went away and came back meanwhile.
- The Scores tab of Kaizen lists measurements, not entries, and has no states.

## Rejected options

- **A store per view.** Home, the bell and the lists would disagree, and each view would need its own command.
- **Marks in the app's browser storage.** Another browser, the Orca panel and `cedarloom status` would not see them, and a reload in a private window would lose them.
- **The `cedarloom` command computing the entries.** It would repeat what each view reads and decides, a second owner of every entry.
- **A mark that holds until the entry is gone.** The command cannot see an entry go away, and an entry that recurs while marked would stay hidden.

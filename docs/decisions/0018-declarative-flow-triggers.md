# 0018: Declarative flow triggers

Builds on [0013](0013-flow-templates-and-run-journal.md): named triggers in `flow.triggers` start runs of flow templates on events. `packages/config/src/triggers.mts` checks and merges them.

## Context

The watcher starts work in two fixed ways: a switch builds issues labelled ready, and `schedules` starts two named runs at a time or after a count of merges. Neither can start another template or one step of it, and a project cannot narrow when they run.

## Decision

- `flow.triggers` maps a trigger name (2 to 64 lowercase letters, digits and `-`, from a letter to a letter or digit) to `{ enabled, trigger, at?, count?, filter?, flow, step?, activeHours?, timezone?, maxRunsPerWindow? }`. `enabled`, `trigger` and `flow`, the id of the flow template to run, are required. `step` starts one step of the flow.
- `trigger` is a closed list, the event catalog of [0020](0020-trigger-event-catalog.md): issue, pull request, release, CI and push events, and `schedule`, each with its filter fields. A later kind, such as `run.ended` for chained runs, joins the catalog. The three this decision began with:
  - `issue.labeled` needs `filter.labels`. It matches an issue that carries one of those labels: when the label is added, and also when the trigger is switched on or the watcher starts, so open issues already labelled are not skipped. Each issue's event key (`dedupKey`) starts it once.
  - `pr.merged` matches a merged pull request, narrowed by `filter.branches` (its base branch) and `filter.labels`.
  - `schedule` needs `at`: every N hours from midnight (`every 4h`, N one of 1, 2, 3, 4, 6, 8, 12 and 24), every day (`daily 04:00`), Monday to Friday (`weekdays 09:00`), a weekday and time (`Mon 04:00`), every 2 weeks (`2w Tue 04:00`, in the weeks an even number of weeks after Monday 5 January 1970) or a day of the month from the 1st to the 28th (`1st 04:00`). It takes no filter. `nextDue` in `packages/shared/src/schedule-time.mts` gives its next time: a time a daylight saving change skips comes at the time it moves to, and one it repeats at its second occurrence.
- Each filter list holds 1 to 50 different names, each 1 to 255 characters without a control or format character or a space at either end. A zero-width joiner inside a name, as in a label that starts with a joined emoji (U+1F468 U+200D U+1F4BB), is allowed.
- A trigger on an issue event needs an issues provider, and one on a repository event a repository provider, that lists the event in its `supportedEvents`. Otherwise the trigger is refused.
- `activeHours` is a window of time, `HH:MM-HH:MM`, from its start to before its end. An end before the start runs across midnight.
- `timezone`, an IANA name such as `Europe/Berlin`, is the zone of `at` and `activeHours`; without it they are in the watcher machine's local time.
- `maxRunsPerWindow` is `{ runs, minutes }`, runs 1 to 100 and minutes 1 to 10,080. A trigger starts a run only while fewer than `runs` of its starts lie in the `minutes` before now. A start exactly that long ago lies outside.
- The user, owner, local and project configs merge in that order. A layer changes a trigger field by field and its filter list by list.
  - The user, owner and local configs each switch a trigger on or off over the ones before them, so the most specific wins. An entry refused for another field still switches its trigger off.
  - A layer that changes a trigger's `trigger` drops the fields the new kind does not take, such as `at` or `filter`.
  - The project config only narrows. It may switch a trigger off, drop names from a filter list or add a list, narrow `activeHours`, lower `runs` or raise `minutes`, and name a later or rarer `at`, in the order every N hours (a larger N is rarer), daily, weekdays, weekly, every 2 weeks, monthly. It never adds a trigger, switches one on, or changes `trigger`, `flow`, `step` or `timezone`.
- The default layer holds three label triggers: `implement`, on, starts the template `flow.select` picks, else `flow.default`, on an issue with the ready label (`labels.ready`), `refine`, on, starts `builtin/refine` on an issue with the refine label (`labels.refine`, default `cl:refine`) and without the ready label, or with it where the build waits for the owner's yes (`autonomy.approvePlans`), and `shape`, off, starts `builtin/shape` on an issue with the shape label (`labels.shape`, default `cl:shape`). `cedarloom config show` and `cedarloom triggers list` name them with the layer `default`, and the app's Triggers page lists them as built-in.
  - It also holds the default run triggers, all off: `maintain`, `backlog`, their `-merges` twins, `triage` and `triage-opened`. The last two start `builtin/triage`, a run of no issue that lists the open issues itself, so a new issue of any author may start it.
  - `pull-requests`, on, is the switch of the follow-up workers on open pull requests, and its flow says whether the watcher reviews those no flow run built. The follow-ups keep their counts and stops in code, so it starts no flow run.
  - The default layer's off is no vote: the user, owner or local config switches one on, and any of them or the project config switches it off.
  - Their event, label and flow come from `labels` and `flow.default`, each set in one place, so a renamed label needs no second edit. A layer sets only their `enabled` and `activeHours`.
  - The watcher's read of labelled issues starts them, with its trust checks, worker cap and limits, which pace them in place of `maxRunsPerWindow`.
- The watcher keeps each trigger's cursor, the place its event reading reached, and each started event key in `triggers.json`. The run's `run.started` names its trigger and `dedupKey`, so one event never starts two runs.

## Consequences

- The ready label's start is the default trigger `implement`, with no second switch; each scheduled run becomes a `schedule` trigger.
- A cloned repository cannot start runs on the owner's machine. Its config can only hold back the triggers the owner set.

## Rejected options

- **Open trigger kinds, named by each provider.** A misspelt kind would never fire and never fail. A closed list fails closed.
- **`issue.labeled` on the label event alone.** Issues labelled while the watcher was stopped, or before the trigger was on, would never start.
- **Triggers in the project config.** A repository would choose what runs, and when, on its owner's machine and account.
- **Default triggers in a static file.** It would hold a second copy of the ready label and the default template, which drifts once a user renames the label.

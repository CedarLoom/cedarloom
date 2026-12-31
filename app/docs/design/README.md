# Design of the app

[app-design.html](app-design.html) is the design every page of the app is built to: one file with invented data, in English and German, light and dark. Read this page before changing a view. Where the design differs from an older issue, the design holds.

The settings are built to [settings-design.html](settings-design.html), in English with invented data. It replaces the page `settings` of `app-design.html`, its guards tab included. See [Settings](#settings).

The page Projects is built to [projects-design.html](projects-design.html), in English with invented data. It replaces the pages `projects` and `board` of `app-design.html`. See [Projects](#projects).

Starting a bench run and reading its result is built to [bench-design.html](bench-design.html), in English with invented data. It replaces the pages `bench-start` and `bench-run` of `app-design.html`; the list of runs stays. See [Bench](#bench).

## Open it

Open the file in a browser. It needs no server and loads nothing. "Design preview" at the bottom left changes the state, the number of agents, the colors and the language, and the address keeps them:

`app-design.html#inbox?n=100&state=offline&lang=de&theme=dark&still=1`

- **Page:** the word after `#`, as in the [table of pages](#pages). `sel=<id>` opens a row, `tab=<name>` a tab.
- **State:** `normal`, `empty`, `loading`, `error`, `offline`, `stopped` (the watcher) or `read` (the app only reads).
- **`still=1`** keeps Home from announcing new rows.
- **Width:** Home also names agent and model where its list is wide enough. Below 1100 px the side column is a sheet. Up to 900 px it is the phone layout, where a table row becomes lines under its name.

## What holds

1. The app is built to this file, the settings to `settings-design.html`, Projects to `projects-design.html`, a bench run to `bench-design.html`.
2. "Your steps" are in the Inbox, not on Projects.
3. An answer waits 10 seconds and can be taken back. A critical approval asks first and then goes out at once.
4. A task is stuck after 30 minutes without output. A setting changes the number.
5. Only a critical approval asks a second time, one of high risk does not. Neither is approved in a group.
6. "Revert it" and an answer in your own words stay out until the app can do them.
7. Without a connection the app shows what it read last and changes nothing. Answers alone are kept in the browser until it is back; a critical approval needs the connection.
8. A flow stays the drawing.
9. Up to 900 px no line stands empty under a title. A message lies over the page, above the status line, so it moves nothing, until it is read or closed; its Undo is in the status line. It keeps above the button or field in use, and the end of the page scrolls clear of it. What belongs to a page, as what its figures count, stands under the title. Wider screens keep the one line under every title.

10. A page is at most 100rem wide and starts at the left; the drawing of a flow keeps the window's width. The filters of Tasks are at most 48rem wide.
11. "Free now" stands beside the page from 1600 px; below that its button opens it. Home names agent and model where its list is wider than 66rem. The file draws both from other widths.

## Settings

Open `settings-design.html` in a browser. `#/t/<topic>` opens a topic, `#/t/<topic>/<key>` a setting, such as `#/t/review/flow.gates.review`.

- **One area for all places:** all projects, an organization, a project. It has nine topics, one search and one place switch. With many projects the switch becomes a list with search.
- **Every setting is one row:** its name, one sentence of what happens, the control with the value in force, where the value comes from, the way back, and the key as a small label.
- **A slider with stops** sets what depends on the order of the risks. "Up to a risk" fills from the left: the level, `merge`, `questions`, `cappedStop` and `ready`. "From a risk up" fills to the right, up to critical: the review gates and the reviewed flow. Dragging only previews; letting go or a tap sets the value, and the arrow keys work. Underneath it is a group of radio buttons.
- **No slider where there is no order:** Ask, Tell and Do are buttons. A model is one choice, or one per risk.
- **A question** comes only when a change lets CedarLoom do more alone or weakens a protection. It floats at the row and moves nothing, and it is red when critical is included. Raising a usage line or the number of workers does not ask: Undo is enough.
- **On a project** a change holds only for the user, until "Share with the team" writes it into the repository's `cedarloom.json`.

In the file and not in the app: the two rows "Use the reviewed flow from" and "Review from". The app has one main review slider in their place, "Second agent reviews from". The gate `review` alone stands under "Rarely needed". The branch rules keep one order, so reading them from the host moves no row.

Not in the file: the factory map on top of Home, German texts, the editors for triggers, flows and own levels, the rule form of the guards, sign-in and plugin approval. They keep what they do today, in the new frame.

## Projects

Open `projects-design.html` in a browser. "Example data" switches between two organizations, one with 60 projects and a single project.

- **One page:** each project stands once, under its organization, with its state, five numbers and its work mode. The Board goes; the start order and the open tickets get a page of their own, Tickets.
- **A row** is one line on a wide screen and two between a phone and a wide screen: the name beside the five numbers, then the state, the work mode and the buttons.
- **State** says only what the numbers do not: a main branch that fails, the tickets that wait for Active.
- **A number** opens its tasks in the side column. A zero is plain text.
- **Three work modes:** Off starts and merges nothing, and a running agent finishes its task. Maintain starts no new ticket and finishes open work. Active starts new tickets too.
- **An organization's switch** moves the projects without a setting of their own, and says beside it how many keep theirs. "Own setting" marks a project that does not move with its organization, also when both have the same mode; "Follow" lets it move again.
- **One question,** before a whole organization becomes Active: how many projects change, how many tickets wait, how many start at once and which projects keep their own. Everything else has Undo.
- **A work mode is one slider** everywhere, narrow in the rows of Projects with the line on what it does as a tooltip. Where a change is saved at once, the arrow keys move and Enter or Space picks, so no mode is set in passing.
- **A project with only zeros and no problem** is folded into one line under its organization. That is decided when the page opens; later the line only says that some have work now.
- **A single project** gets no row for its organization.

Not in the file: loading, failed reads, the filter and German texts. They keep what they do today.

## Bench

Open `bench-design.html` in a browser. "Example data" switches between the start page, a run at work and its results, and the address keeps it, such as `bench-design.html#endedMany`.

The start page:

- **One page, no tabs:** pick one finished task, add setups, start. The switch "All options" adds the rest: several tasks, a flow and a reviewer for each setup, the tries.
- **"As it ran" is always in the run,** with the agent, model, effort and flow of the task's record. A task the bench cannot run says why and cannot be picked.
- **A card per risk level** adds the setup your settings give a ticket of that risk.
- **One table per agent** has a row for each model and a column for each effort. A cell is one setup with its price a try. The name of a model, an effort or the agent adds all its setups, and a second click takes them out. A line above the tables says before the click what it adds and costs.
- **"This run" stays in sight** with every setup, the tries, the time, the tokens and the cost. A run holds 20 setups. Start asks once, with the cost.
- **From six setups on** it offers one try each first, then only the best three again.

The result:

- **The answer comes first:** which setup to use for which risk, with the best, the cheapest and the fastest that are as good. When every score range overlaps and the best is not the cheapest, it says that nothing can be concluded yet, and which tries would settle it at what cost.
- **From seven setups on** a chart shows score against cost. A setup no other beats has a filled dot and a letter, the advised one a double ring. Below stand "Did more effort pay off?", one row for each model, and the ranked table. Setups clearly worse than the best and beaten at their cost are folded into one line.
- **A try that reached the usage limit** is shown and paid for, but not counted.
- **While a run is at work** the rows keep the order of the run and the answer keeps its size, so nothing moves when it ends.
- **"Use for builds" and "Learn more first"** stand beside the result. A next step only fills the start page.

Not in the file: suites, comparing two runs, sharing a run, one try in full, loading, failed reads and German texts. They keep what they do today.

## What is in the file and not in the app

- **The list of steps** on the page Flows. The drawing stays, with its marks for running, trying again and stuck. The frame, the side column, the states and the marks of that page are built.
- **A button with a dashed line** needs a function the app lacks. It is built together with that function and is not shown before. Its note "has to be built first" is no text of the app.
- **The setting "Hold my answers for".** The time is always 10 seconds.
- **Names, numbers, settings and guard rules** are invented. The app's own come from the config schema and the `cedarloom` command.

## What the file leaves open

- A line the app has no data for is left out, such as the reason of a risk or the proof of a goal.
- What a page can do today and the file does not show stays: in the side column, or below the list. The pull request names it.
- The question before a critical merge shows the full commit, not 7 characters.
- A guard rule that is locked has its switch off limits, a lock beside it and the reason in words.

## Checks for every page

A page's spec in [packages/ui/e2e](../../packages/ui/e2e) shows, from [fixtures.ts](../../packages/ui/e2e/fixtures.ts):

- **Fits:** nothing scrolls sideways but the Inbox's filters on a phone, and no text is cut but a long project name in the Inbox, at 320, 390, 768, 1280 and 1440 px, in English and in German.
- **Accessible:** axe finds nothing, light and dark. Column heads reach a screen reader on a phone too.
- **Keyboard:** each action works without a mouse, and the focus never falls back to the start of the page.
- **Still:** no action, message, loading or new data moves what is on the page. Only what one asks for moves: a sort, a filter, "Show more", a jump, a sheet, the bar for ticked rows.
- **States:** empty says why, loading has the height of what comes, an error keeps the last list and says from when it is.
- **Size:** text from 12 px, in tables from 13 px. Targets from 24 px, and from 40 px up to a width of 900 px.

The changed screenshots are committed in both themes, and the way of each task in `tasks-measured.spec.ts` is no longer than before. The part a page replaces goes in the same pull request.

## Pages

| In the file                                               | View in `packages/ui/src`                                                                                                                                                                                                              |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frame, top bar, side column, status line                  | `shell.tsx`, `top-bar.tsx`, `pages.tsx`, `command-palette.tsx`                                                                                                                                                                         |
| `home`                                                    | `home.tsx`, `factory-map.tsx`, `running.tsx`, `open-work.tsx`                                                                                                                                                                          |
| `inbox`, and the cards behind the four buttons at the top | `inbox.tsx`, `inbox-gates.tsx`, `owner-steps.tsx`, `attention.tsx`                                                                                                                                                                     |
| `order`                                                   | `tickets-page.tsx`, `queue.tsx`, `tickets.tsx`, `idea-form.tsx`                                                                                                                                                                        |
| `pulls`, `pull`                                           | `pulls.tsx`, `pull.tsx`, `pull-parts.tsx`                                                                                                                                                                                              |
| `tasks`, `history`, `task`                                | `tasks.tsx`, `history.tsx`, `task.tsx`, `task-live.tsx`, `task-runs.tsx`                                                                                                                                                               |
| `project`, and Projects from `projects-design.html`       | `projects.tsx`, `projects-rows.tsx`, `projects-question.tsx`, `cell-pane.tsx`, `project.tsx`, `project-overview.tsx`                                                                                                                   |
| `flows`, `triggers`, `runs`                               | `flows.tsx`, `triggers.tsx`, `template-runs.tsx`                                                                                                                                                                                       |
| `kaizen` (`tab=mishaps`, `props`, `alone`, `triage`)      | `kaizen.tsx`, `mishaps.tsx`, `proposals.tsx`, `choices.tsx`, `triage.tsx`                                                                                                                                                              |
| `bench`                                                   | `bench.tsx`, `bench-runs.tsx`, `bench-try.tsx`                                                                                                                                                                                         |
| `bench-start`, `bench-run`, in `bench-design.html`        | `bench-start.tsx`, `bench-setups.tsx`, `bench-model-list.tsx`, `bench-show.tsx`, `bench-advice.tsx`, `bench-chart.tsx`, `bench-table.tsx`, `bench-tries.tsx`, `bench-use.tsx`, `bench-rows.tsx`, `bench-effort.tsx`, `bench-aside.tsx` |
| `metrics`, `cost`, `usage`, `groups`                      | `flow.tsx`, `cost.tsx`, `usage.tsx`, `cost-groups.tsx`                                                                                                                                                                                 |
| `health`, `resources`, `logs`                             | `health.tsx`, `resources.tsx`, `logs.tsx`                                                                                                                                                                                              |
| `settings`, in `settings-design.html`                     | `settings.tsx`, `settings-form.tsx`, `usage-now.tsx`, `account-limits.tsx`, `features.tsx`, `agents.tsx`, `guards.tsx`, `config.tsx`, `extension-settings.tsx`, `plugins.tsx`, `display.tsx`                                           |
| `accounts`                                                | `accounts.tsx`                                                                                                                                                                                                                         |
| `ext`                                                     | `extension-view.tsx`                                                                                                                                                                                                                   |

Pages the file does not show are made of its parts:

| Page                                            | Parts                                                                            |
| ----------------------------------------------- | -------------------------------------------------------------------------------- |
| A scored task, `scored-task-detail.tsx`         | The task page and a table of criteria with score and reason                      |
| Held starts, `held-detail.tsx`                  | A table of ticket, reason and since; the side column with "Release"              |
| One tool call, `tool-detail.tsx`                | The side column of a step: input, output, time                                   |
| One cause of mishaps, `mishap-detail.tsx`       | A table of its cases                                                             |
| What a plugin brings, `inventory.tsx`           | A table of kind, name and what it does                                           |
| Add an extension from an address, `plugins.tsx` | A setting row for the address, then the question in the foot with what it may do |
| A chain of flows, `flow-chain-stage.tsx`        | The drawing it has today, in the new frame                                       |
| A flow as text, `flow-panels.tsx`               | The side column with the text and "Copy"                                         |

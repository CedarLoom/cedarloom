# UI design

[app.html](app.html) is the reference design of the web UI in `packages/ui`. Open it in a browser from a clone: after `pnpm install` it uses the fonts of `@cedarloom/brand`, which `packages/ui` installs. Its data is synthetic and embedded in the page.

## Views

The sidebar holds fourteen views in three groups, and the views of approved extensions that name no built-in page slot in a group of their own between Monitor and Setup. Below `48em` a top bar opens them in a drawer. A view with tabs names the open tab in its address (`?tab=`), and the addresses of former views lead to the view and tab that hold them now.

- **Work**
  - **Home**: what waits for the owner first, then tiles, the watcher's health, work in progress, open and merged pull requests, and held and next starts.
  - **Inbox**: what waits for the owner, as group filters with counts, the problems on top, then a table per group by owner and repository, oldest first.
  - **Board**: tabs Board (Ready in start order with held starts below, In progress, Review and Done), Queue (what the watcher starts next) and Owner steps.
  - **Projects**: every watched repository under its organization, with its clone, workers, pull requests, issues, main's checks, last release and tokens of the last 7 days, and links to its Changes, Board and Settings.
  - **Changes**: the changes of a watched repository's clone, newest first, each with its operations and its undo.
  - **Tasks**: key numbers and weekly trends of the watcher's tasks, with a table view.
  - **Cost**: tabs Cost (tokens per merged change over a window) and Usage report.
  - **Flow**: time from claim to merge, owner touches, pull requests and jobs per day.
  - **Bench**: the recorded bench runs, one suite at a time.
- **Monitor**
  - **Health**: tabs Overview (the watcher and its checks), Resources (what CedarLoom uses on the machine, with memory over the last 24 hours) and Logs.
  - **Kaizen**: tabs Scores, Mishaps and Choices made for you.
  - **Accounts**: each agent's accounts as its accounts provider reads them now, with their use against the usage lines and extensions' row actions.
- **Setup**
  - **Plugins**: tabs Installed (the extensions `cedarloom ext` stores), Approved (the pinned catalog, installed and approved in one step), Inventory (the skills, hooks, rule layers and approved extensions CedarLoom adds to the agents) and Add from URL; an extension runs only once approved.
  - **Settings**: tabs All settings, Features, Agents, Config and Shortcuts.

[app.html](app.html) keeps its earlier menu, with Overview, Queue, Runs, Owner steps, Doctor, Setup, Config and Shortcuts as views of their own.

The second-brain dashboard that the app embeds has its own reference design in [CedarLoom/second-brain](https://github.com/CedarLoom/second-brain/tree/main/docs/design).

## What the design fixes

- Light and dark themes follow the system setting, with a switch (`t`). Layouts hold at 1280 px and at 390 px.
- Status never depends on color alone: badges carry an icon and text, and held cards are hatched.
- A held card shows its own issue title, with a "Blocked by" chip that names the blocker. Ready counts only ready cards.
- Each start in Starts next shows how many issues it unblocks. The In progress tile names workers and coordinators apart.
- A failing Doctor check shows a count on the Doctor menu item.
- Trend axes start at 0.
- On phone, every control is at least 44 px tall, links to a section land below the sticky header, and the menu and the repository filter fade on a side where more items hide.

## Behavior the build adds

- A board card is one link (its title), without a second tab stop for the GitHub icon.
- The "Blocked by" chip links to the blocking issue. A coordinator card lists each of its issues as its own link.
- Charts announce the focused week to screen readers and open their tooltip on tap.
- A skip link leads to the main content, and focus moves to the main content after a view change.
- On phone, the views sit in a drawer behind a menu button in place of the menu's scrolling row.
- Change badges state their direction in words ("better", "worse"), not by color alone.

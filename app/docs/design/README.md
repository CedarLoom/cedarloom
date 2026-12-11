# UI design

[app.html](app.html) is the reference design of the web UI in `packages/ui`. Open it in a browser from a clone: it uses the fonts in `brand/fonts`. Its data is synthetic and embedded in the page.

## Views

- **Overview**: the steps that wait for the owner first, four tiles (in progress, open pull requests, merged, held starts), the watcher's health, and lists of work in progress, open pull requests, starts in order, held starts and merged changes.
- **Board**: Ready (in start order, held starts below), In progress, Review and Done, with a filter by repository.
- **Tasks**: weekly trends of the task score, the first-time green rate, tokens per merged change and merged changes, with a table view.
- **Queue**, **Runs**, **Owner steps**, **Doctor**, **Setup**, **Config** and **Shortcuts**.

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
- Change badges state their direction in words ("better", "worse"), not by color alone.

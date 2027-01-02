---
name: setup
description: "Sets up a repository for agents in Claude Code, Codex, Antigravity, OpenCode and Copilot CLI as a guided sequence: detects what is missing, asks what to set up and in which scope, then only what the answers open. Use when asked to set up, onboard, update or audit a project's agent setup."
disable-model-invocation: true
argument-hint: "[<area>...]"
metadata:
  writes: "Each item only after you approve it. Installs or updates of the `cedarloom` command, the app and Node.js, never with sudo. Through `cedarloom setup --apply`, one command for you to run at the end, which needs the plugin installed in Claude Code, Codex, Antigravity or Copilot CLI too (OpenCode alone is not enough), the keys the user config lacks and the CedarLoom labels the repository lacks. Through `cedarloom config set`, in the scope you pick: the issue provider and trusted authors in the project scope, model grades and review bots; a user- or local-scope write only where `autonomy.actions.configEdits` passes it, else one block of commands for you to run. `AGENTS.md` and, with Claude Code, `CLAUDE.md` with only `@AGENTS.md`; with Claude Code, `.claude/skills/verify/SKILL.md`; footgun docs under `docs/agents/`; `sensitivePaths` in `cedarloom.json`; `.github/ISSUE_TEMPLATE/work.md`; the dev container configuration; the release workflow and release-please config. Never a secret or the sandbox key: those are your steps."
---

# Setting up projects

Run in the repository root, in this order: [Detect](#detect), [Ask](#ask), Plan, Apply, [Review](#review), [Report](#report). $ARGUMENTS (Codex: the text after the skill name) names areas of [assets/areas.json](assets/areas.json), such as `agents-md`, `devcontainer` or `release`: they answer round 1's areas question. A name that is no area: list the areas and stop. `<skill folder>` is this skill's folder (Claude Code: `${CLAUDE_SKILL_DIR}`).

Each file is an offer the user accepts or declines; where one exists, propose only the differences. What each area compares and applies: [areas.md](references/areas.md). It sends `devcontainer` and a container sandbox to [devcontainer.md](references/devcontainer.md); `agents-md` and project rules to [agents-md.md](references/agents-md.md), with the project lines of [project.md](assets/project.md) and the issue template [work.md](assets/work.md); `release` to [release.md](references/release.md), with the npm jobs of [npm-publish.yml](assets/npm-publish.yml).

Process: plan first, then apply. Questions and approvals go to the user in the session only while the user allows terminal questions; otherwise each recommendation is a stated assumption in the plan, and the run stops before Apply.
- **Read only.** [Ask](#ask), then each chosen area's comparison. Write, install, and remove nothing but the plan file and the answers. Do not build or start a container.
- **Plan.** With the `cedarloom` area, the warnings `cedarloom setup` printed, its plan as one item and the advice on this machine's skills and memory. Then one list of config writes with their scope, files created, changed, or removed, each with its new text or diff, packages added to the image, container build or rebuild, the user's steps, and skipped steps with the reason. Mark destructive items: overwriting or removing files, and removing or rebuilding a container. Ask: apply all, a subset, or cancel. A warning blocks no item.
- **Apply.** Apply only approved items, as [areas.md](references/areas.md) says. Right before each destructive item, show the diff or list and ask again.

Outside the repository, change nothing but through `cedarloom config set` and approved [detection](#detect) installs. A rules file and the setting that names it are the user's to write: show the text and the command. Never run sudo or AUR installs: for those and any other user-scope step, give the user the command and stop.

## Detect

`node <skill folder>/scripts/detect.mjs > <detection file>`, a new file in a temporary folder: the facts for each step. Before Ask, offer each `install` it names (`app.nodeInstall` with the app alone), run the approved ones, then rerun it (a new Node.js needs a new session); a URL or `nvm` line is the user's step. If it cannot start, Node.js is missing or too old: name the README's requirements and stop.

## Ask

Round by round: `node <skill folder>/scripts/questions.mjs <detection file> <answers file> <payload file>`, the answers file `{}` at first, writes the next round as the render-only payload of the `shape` skill from `@cedarloom/skills` and prints each question's number with its id. Render it with `node <shape script> render <payload file>`, the script `node <skill folder>/../workflow/scripts/skill-file.mjs shape shape.mjs` prints, send the text unchanged and wait for one reply. A round with one question may use the question tool instead. Add each reply's answers to the answers file by those ids, `{ "<id>": "<answer>" }`. For `ok`, write each question's `recommended` value from the payload file, in the printed order, never the word `ok`; then run it again. Exit 2 names an answer it refuses: ask that question again. With `no question left`, the payload holds every decision: go on to the comparison.

Round 1 asks which areas to set up and which installed agents the project uses. No agent: stop without changes. Scope every step to the selected agents; leave others' files in place. Each chosen area then asks its scope and the questions its answers open. An area's own comparison questions (stack confirmation, the `AGENTS.md` differences to merge) join the last round.

## Review

After the apply step, give the diff (`git diff` against the default branch plus untracked files) and the plan to a review subagent. It reports each failed item with the file and line:
- Every command and tool in the touched `AGENTS.md` files exists where that file says it runs (container or host).
- Statements in `AGENTS.md` that the run checked (commands, test status, build output, reproducibility) match the checks.
- Each link in a touched `AGENTS.md` resolves. `cedarloom lint` exits 0, or 1 for errors in untouched files. A new `AGENTS.md` has its sections in the order of [agents-md.md](references/agents-md.md), and a new `CLAUDE.md` is exactly `@AGENTS.md`. An existing `AGENTS.md`: its diff holds only the parts the user picked, and `CLAUDE.md` is unchanged.
- A folder `AGENTS.md` or `CLAUDE.md` added inside a docs or site source folder is excluded from that build (for example `exclude_docs` in MkDocs).
- Each config write took its planned scope: `cedarloom config show`.
- The branch merges cleanly into the default branch. Otherwise merge it in and resolve the conflicts before pushing.

Fix the findings within the approved plan. Report the others.

## Report

With the `cedarloom` area, the warnings first, then the advice the user has not acted on. Then a table of each config write with its scope and each changed file, the user's steps, and steps skipped with the reason. Include the container launch result and the project checks run inside it. Report MCP/browser connections as verified, unavailable, skipped, or untested. Then give launch commands for selected host agents and the container command prefix, and with Claude Code the watcher's `cedarloom start` and `cedarloom stop`. End with `cedarloom setup --apply <plan file>` for the user to run first, where they approved the `cedarloom` item and its plan changes something.

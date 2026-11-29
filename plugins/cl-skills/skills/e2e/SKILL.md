---
name: e2e
description: "Drives a browser flow through the running app and reports pass or fail per step with evidence. Installs no driver."
disable-model-invocation: true
argument-hint: "<flow or URL> [cli | mcp | chrome]"
metadata:
  when: "On request, to see a flow work in the browser before a change ships."
  writes: "Nothing by default: pass or fail per step with evidence in the conversation; a Playwright spec only when you accept one."
---

# E2E

Typed as `/cl-skills:e2e <flow or URL> [cli | mcp | chrome]`.

## Driver

Pick the driver before anything starts, the first that holds:

1. The argument names `cli`, `mcp` or `chrome`: that one. `chrome` is Claude in Chrome, a Claude Code feature: never a fallback.
2. `playwright-cli --version` succeeds, run where `AGENTS.md` says tools run (a dev container, for one): Playwright CLI. Every call takes `-s=<branch>`, with `/` written as `-`, so parallel worktrees share no browser. Headless, unless the user asks to watch (`--headed` on `open`).
3. Playwright MCP tools (`browser_snapshot` and the like) are in the session: MCP. For parallel sessions, suggest starting the server with `--isolated`.
4. None, or the named driver is missing: stop and print the routes of [drivers.md](drivers.md). Never install a driver.

## Steps

1. **Flow.** From the argument; without one, from the diff and the plan's acceptance criteria. List each step with its expected result before the browser opens.
2. **Launch**, unless the app already runs: as the project's run skill says (in Claude Code, the one `/run` uses), else as `AGENTS.md` says, else with the package scripts. No way to launch: stop and say so; in Claude Code, suggest `/run-skill-generator`.
3. **Drive** one step at a time: snapshot, act, check the expected result in a new snapshot, read the console errors. After a failed step, go on only with steps that do not depend on it.
4. **Report** per step: pass or fail, a snapshot excerpt or a screenshot path, and the console errors. Name each step that did not run.
5. **Spec.** Offer a Playwright spec only when both hold: the test rule calls for one (a test is added only when it fails with the change reverted), and the project already has Playwright Test. Once the user accepts, write it like the project's existing specs and see it fail with the change reverted. Otherwise write none and say why; never add Playwright to a project.
6. **Clean up.** Close the browser session and stop the app this run started; leave an app that already ran.

Evidence files go outside the repository or to a git-ignored path: the run leaves no untracked file.

## Who drives

- **Claude Code:** one `general-purpose` subagent on `opus` at effort `high` runs step 3 and returns only the verdicts, the console errors and the evidence paths, so the snapshots stay out of this session. With `chrome`, drive inline: whether a subagent gets the Claude in Chrome tools is unverified.
- **Codex:** drive inline, with `cli` or `mcp`. `chrome`, `/run` and `/run-skill-generator` are Claude Code features: launch from `AGENTS.md` or the package scripts.

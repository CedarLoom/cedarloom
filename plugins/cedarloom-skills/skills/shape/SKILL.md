---
name: shape
description: "Plans one or more goals: settled decisions and open questions in one message."
disable-model-invocation: true
argument-hint: "[goal or goals] [--templates <a,b>] [--format <file|inline>]"
metadata:
  writes: "One JSON payload file, and any inline format given, in a temporary folder outside the repository; nothing in the repository."
---

# Shape

Plans and refines one or multiple goals into settled decisions and one bulk message of open questions (`1 yes, 2 B, override D1: ...`, or `ok`), editing nothing in the repository. `shape` below is `node <skill folder>/scripts/shape.mts` (Claude Code: `<skill folder>` is `${CLAUDE_SKILL_DIR}`). Under `node_modules` Node runs no `.mts`: run the `.mjs` beside each script.

## Modes

- **Goal planning (`/shape <goal or goals>`):** Runs steps 1 to 6 below across every active checklist template.
- **Render-only (called by `spec`, `refine`, or other workflows):** Skip steps 1 and 2, build the JSON with `decisions: []` (or omitted) and only the open `questions`, and run steps 4 to 6.

## Configuration

- Checklist templates: `--templates <a,b>` takes shipped names or files (relative paths resolve against the working folder). Without it the shipped [general](assets/templates/general.md), [architecture](assets/templates/architecture.md) and [tickets](assets/templates/tickets.md) apply.
- Format template: `--format <file>`, else [assets/format.md](assets/format.md) (whose leading comment documents every placeholder). A shorthand fragment without `{{#questions}}` or `{{#decisions}}` overrides only the question block. Pass an inline format string by writing it to a file in a temporary folder outside the repository with the file tool (never through the shell) and passing `--format <file>`.

## Workflow

1. **Resolve templates and format.** Run `shape resolve` with any invocation options (`--templates`, `--format`). On exit 2, fix what it names and run again.
2. **Inspect read-only.** Read `AGENTS.md`, relevant source files, tests, and docs to answer what codebase facts already settle. Make no repository edits.
3. **Work through every active checklist across all goals.** For each item across all goals:
   - **Decisions made (`decisions`):** Record choices settled by code, docs, or clear best practice with `id` (`D1`, ...), `topic`, `title`, `decision`, `reason`, `pros` and `cons` (each a list of short texts), and `confidence` (`high`, `medium`, or `low`) so the owner can accept or override (`override D2: ...`).
   - **Needs your decision (`questions`):** Record choices needing owner input (taste, scope, architecture trade-off, priority, split choice, or risk) with `topic`, `question` ending in `?`, `context`, `options` (each option mapping key to text or `{ text, pros, cons }`, with `pros` and `cons` again lists of short texts), `recommended`, `reason`, and `confidence` (`high`, `medium`, or `low`). Drop any question whose answer changes nothing.
4. **Render.** Write the JSON payload (`summary`, `decisions`, `questions`) to a temporary folder outside the repository and run `shape render <input.json>` (with `--format <file>` when given; write any inline format string to a file in that same temporary folder with the file tool, never through the shell). On exit 2, fix what it names and render again.
5. **Send and wait.** Send the rendered output unchanged as one message and wait for one bulk reply. Use the interactive question tool only when the user asks for it.
6. **Apply the reply.** `ok` accepts all decisions and recommendations; `override D1: ...` changes a settled decision; an omitted question number stays open. Record every settled choice and run another round only if answers open new questions or contradict earlier facts.

Nobody to answer (a headless, scheduled, or away run): ask nothing, take each recommendation and decision as a stated assumption, and include the rendered output in the report so the owner can review or override later.

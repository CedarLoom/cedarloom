# CedarLoom integration

Load this file only when CedarLoom is active (`CedarLoom: active` in the session context or `CEDARLOOM_ACTIVE=1`). Skip every rule below in standalone sessions.

## Sensitive paths

Check `sensitivePaths` in `cedarloom.json` when classifying risk. Any file at or under a `sensitivePaths` entry raises the risk floor to `critical`; CedarLoom's `gate.mjs` refuses a lower `--risk` value before checks run.

## Away mode

While CedarLoom `away` mode is active and terminal questions are refused:

1. State once how your agent notes bring the session back: `node <the cedarloom:workflow skill's folder>/../../hooks/config.mjs --notes --agent <claude|codex|antigravity|opencode|copilot>` prints them, else the session holds them.
2. Do not invoke the interactive question tool. Send open questions where the task brief directs, else open one issue per task in the project's configured tracker, else record them in the report.
3. List every question settled by recommendation in the spec so the user can revise it later by running `spec` with the spec file path.

## Workflow question formatting and spec verification

- When the user asks for the question tool in a settlement round, format each question with CedarLoom's `workflow` `scripts/text.mjs question` helper when available.
- For `critical` specs (or specs whose decisions depend on research claims), run a read-only `cedarloom:verify` subagent on the drafted spec before handing off to implementation. It checks cited files, lines, URLs, and acceptance rows and returns `passed` or `not passed` with evidence.

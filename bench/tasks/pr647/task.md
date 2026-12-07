# Scan Claude Code transcripts and count tools, skills and subagents

## What

Add one zero-dependency Node script that reads Claude Code session transcripts (`~/.claude/projects/*/*.jsonl` and the `subagents/` folder of each session) and counts what the agent used.

It counts, per session, day and project:

- tool names, including MCP tools (`mcp__<server>__<tool>`)
- subagent types (the `subagent_type` of `Agent` or `Task` calls)
- skills, detected three ways: a `Skill` tool call, a slash command in a user message, and a read of a `SKILL.md` file
- tool errors per tool name
- token totals per model

## Why

People install many skills, plugins and agents and cannot see which ones are used. The transcripts already hold the answer, so this costs no tokens and needs no hooks.

## Notes

- The transcript format is not a documented interface. Skip unknown records; never fail on them.
- The script may read a tool input in memory to find a name. It stores names and counts only (see the privacy issue).
- No price table. For cost, the README points to ccusage.
- Prior art to learn from: the `session-report` plugin in Anthropic's plugin directory and `cskwork/skill-usage-stats`. Write our own code; do not copy theirs.

## Done when

- [ ] `node scripts/scan.mjs --since 7d --json` prints counts for tools, skills, subagents, errors and tokens.
- [ ] Subagent transcripts are included and attributed to their parent session.
- [ ] A committed fixture transcript with known counts passes a parser test with hardcoded expected values.
- [ ] A transcript with unknown or broken lines is scanned without an error, and the skipped line count is reported.
- [ ] The script runs on Node 18+ with no `npm install`.


# Usage report command with Markdown and JSON output

## What

Add a skill and slash command, `/monitor-report`, that runs the scanner and shows the result: the most used tools, skills and subagents for a period, with error counts beside them.

## Why

A count nobody reads has no value. The report is the first thing a user sees of this plugin.

## Notes

- The script emits JSON with a schema version. The skill renders a Markdown table from it. No HTML dashboard.
- Periods: `24h`, `7d` (default), `30d`, `all`. Filter by project.
- The skill adds no numbers of its own. Every figure comes from the JSON.

## Done when

- [ ] `/monitor-report` prints a table of the top tools, skills and subagents for the last 7 days.
- [ ] `--since` and `--project` work.
- [ ] The JSON output has a `schema_version` field and is described in the README.
- [ ] On a machine with no transcripts, the command says so in one line and exits cleanly.


# Privacy contract: store names and counts only, and test it

## What

Define the fields this plugin may store and enforce the list with a test.

Allowed: tool, skill, subagent, plugin and MCP server names; counts; timestamps; session id; model name; a project label; token totals.

Never stored: prompt text, assistant text, thinking, tool input, tool output, file contents, file paths, shell commands, secrets.

## Why

Transcripts contain private text and sometimes secrets. A monitoring tool must not become a second copy of them. Claude Code's own telemetry redacts text by default; this plugin follows the same rule.

## Notes

- The scanner reads text in memory to derive a name or a class. It writes only fields on the allowlist.
- The project label is the folder name by default. A setting replaces it with a short hash.
- Anything beyond the allowlist is a separate opt-in setting, off by default, and named in the README.
- Nothing leaves the machine. The plugin makes no network calls.

## Done when

- [ ] The README has a "What is stored" section with the allowlist.
- [ ] A test feeds a fixture transcript that contains marker strings in prompts, tool inputs and tool outputs, and fails if any marker appears in the output.
- [ ] A test fails if the output contains a field that is not on the allowlist.
- [ ] The hashed project label option works and is tested.


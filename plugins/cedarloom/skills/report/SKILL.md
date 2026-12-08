---
name: report
description: "Shows the most used tools, skills and subagents of your Claude Code, Codex and Antigravity sessions for a period, with their error counts, from the local transcripts, and writes a chart page of them and the mishap log."
argument-hint: "[24h | 7d | 30d | all] [--since <period or date>] [--host <host>] [--project <name>] [--hash-projects]"
disable-model-invocation: true
metadata:
  when: "On request, to see which tools, skills and subagents you use and which fail."
  writes: "One table in the conversation and the page report.html in the CedarLoom state folder."
---

# Usage report

Arguments: $ARGUMENTS (Codex: the text after the skill name). The period is a bare `24h`, `7d`, `30d` or `all`, else the value of `--since`, else `7d`. `--host <claude | codex | antigravity>`, `--project <name>` and `--hash-projects` pass on as they are.

1. Run `node <skill folder>/../../scan.mts --since <period>` with `--host`, `--project` and `--hash-projects` when given (Claude Code: `<skill folder>` is `${CLAUDE_SKILL_DIR}`). It prints one Markdown table, or one line when there is nothing to show; a refusal names the argument it refused.
2. Run `node <skill folder>/../../report.mts --since <period>` with the `--host`, `--project` and `--hash-projects` of step 1. It writes the chart page and prints its path.
3. Show the table as it is, then the page path. Add no number, total or estimate of your own: every figure comes from the scripts.

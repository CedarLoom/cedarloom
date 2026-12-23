---
name: away
description: "Makes every session of the user's account on this machine work alone, refusing the question tool and plan mode until off or for a span; off asks every queued owner question of the watched repositories in one message. Use when the user leaves the terminal, and with off on return."
disable-model-invocation: true
argument-hint: "[30|30m|2h|until HH:MM|off]"
metadata:
  writes: "One machine-wide file in the CedarLoom state folder (away/all.json: the away span's start and end and the folder and process that set it; away/returned-<end>.json once a span's return started in that process), and one per Claude Code process in the plugin's data folder (ask/<process id>.json: the away the mode starts the session in, or here once off ends it). Off also posts your answer to each worker question you answer (cedarloom answer), writes a comment and new labels on each question issue you answer or defer, a close as not planned of each one you reject, and the cl:deferred label there when it lacks it. The return marks the question steps it presented as seen in the watcher's attention.json (cedarloom attention seen)."
---

# Away

Questions are open by default; the `mode` setting of the user config (`cedarloom config set mode away`) sets how a session starts: unset or `here` here, `away` away. This command takes every session on this machine that shares the CedarLoom state folder away, workers included and each that starts or resumes meanwhile. Alone, it is away until `off`; a span sets an end: `30` or `30m` minutes, `2h` hours, `until HH:MM` (local time, the next such time), and the away ends there on its own. Only `off` ends an away sooner. While away, sessions ask nothing; the line says where open questions go, and your agent notes say what is refused and where `off` works.

First read your agent notes, which `node <this skill's folder>/../../hooks/config.mts --notes --agent <claude|codex|antigravity|opencode|copilot>` prints.

- They name an away script: run it from the project folder; the plugin folder is two levels above this skill's folder. Pass the argument as one single-quoted word, only in one of the forms above or `off`; else name the forms and stop. Its output is the hook line.
- Else the plugin's hook has already set the state and added a line above as context.

Then:
- A span, or a hook line that names the forms: answer with that line alone.
- `off`: when the hook line says the command changed nothing, give its reason and stop. Else run the [question queue](references/queue.md).
- No such line: the hook did not run; say so in one line.

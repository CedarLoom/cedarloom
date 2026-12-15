---
name: away
description: "Works alone in every session of your user account on this machine: refuses the question tool and plan mode until off or for a span. Off comes back and asks up to 5 queued owner questions."
disable-model-invocation: true
argument-hint: "[30|30m|2h|until HH:MM|off]"
metadata:
  when: "On request: when you leave the terminal, and with off when you are back. Off asks the queue of this folder's repository and local queue: run it in each project's clone."
  writes: "One machine-wide file in the plugin's data folder (ask/all.json: the away span's end and the folder and process that set it), and one per Claude Code process (ask/<process id>.json: the away the mode starts the session in, or here once off ends it). Off also writes a comment and new labels on each issue you answer or defer in this repository, a close as not planned of each one you reject, and the cl:deferred label there when it lacks it; status and answer lines in the local queue."
---

# Away

Questions are open by default; the `mode` setting of the user config (`cedarloom config set mode away`) sets how a session starts: unset or `here` here, `away` away. This command takes every session on this machine that shares this plugin's data folder away, workers included and each that starts or resumes meanwhile. Alone, it is away until `off`; a span sets an end: `30` or `30m` minutes, `2h` hours, `until HH:MM` (local time, the next such time), and the away ends there on its own. Only `off` ends an away sooner. While away, sessions ask nothing; the line says where open questions go, and your agent notes say what is refused and where `off` works.

- Your agent notes name an away script: run it from the project folder; the plugin folder is two levels above this skill's folder. Pass the argument as one single-quoted word, only in one of the forms above or `off`; else name the forms and stop. Its output is the hook line.
- Else the plugin's hook has already set the state and added a line above as context.

Then:
- A span, or a hook line that names the forms: answer with that line alone.
- `off`: when the hook line says the command changed nothing, give its reason and stop. Else run the [question queue](references/queue.md), at most 5 questions.
- No such line: the hook did not run, or your agent notes say this agent cannot set the state; say so in one line.

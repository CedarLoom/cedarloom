# Questions and away

A session decides what the code, the docs or a safe default settles, and asks you the rest. While you are here it asks in the terminal; while you are away it keeps working and saves its questions for you. This page states when a session asks, how a question reads, where it goes, and how away mode and the question queue work. The quick tour: [Concepts](https://cedarloom.github.io/cedarloom/concepts#questions-and-away-mode).

The texts agents load: Decide or ask in the [working rules](../plugins/cedarloom/rules/global.md), the [away skill](../plugins/cedarloom/skills/away/SKILL.md) and its [question queue](../plugins/cedarloom/skills/away/queue.md). The hook and its state files: [Terminal questions](plugins.md#terminal-questions). The labels: [Owner questions](plugins.md#owner-questions). Away mode and its hook run only on some hosts ([Hosts](plugins.md#hosts)).

## Decide or ask

- A session decides when research, the code, the docs or a safe default settles the choice. It says what and why in one line, and prefers what is easy to undo.
- It asks when the choice is yours (taste, priorities, scope, money, risk), when you would notice the result, or when an ambiguity changes it.
- Unsure whether to ask, it asks once. Unsure whose risk it is, it asks once and recommends the cheapest option.
- While an answer is open, it takes the safer, reversible reading, flags it, and goes on with the work that does not depend on the answer.
- During a diagnosis, production access or production data waits for your explicit yes; a safe default never stands in for it ([Diagnose](workflow.md#diagnose)).

Example: two names for a new setting fit equally. The session asks, recommends one, and goes on with the rest of the change meanwhile.

## The question format

The session researches its recommended option first. Each question has four parts:

| Part | Holds |
|---|---|
| What | the question, in one sentence |
| Impact | each option with its trade-off |
| Why now | why the answer is needed at this point |
| Recommendation | one option first, labeled "(Recommended)", with its reason and a confidence (high, medium or low) |

The `question` kind of the text script checks this format ([GitHub texts](plugins.md#github-texts)): a question over 140 characters, or an issue, commit or task ID in the question or an option label, is refused.

Example:

```text
What: Store the cache in the plugin's data folder or in the repository?
Impact: data folder (Recommended): survives a clone, not shared. Repository: shared, adds a file to every diff.
Why now: the cache path is in the next commit.
Recommendation: data folder, since the cache holds machine paths; confidence high.
```

## Where questions go

1. Where the task brief sends them. A worker's brief sends them to its result file ([result file](runtime-adapters.md#result-file)), and the coordinator brings them to you.
2. Else, while you answer terminal questions, to you, through the question tool.
3. Else into one issue per task in the project's tracker.
4. Else into the session's report.

An issue labeled `cl:needs-human` joins [the question queue](#the-question-queue). On a public repository a question issue is public.

## Here and away

| State | The question tool and plan mode | Open questions |
|---|---|---|
| here | allowed | asked in the terminal |
| away | refused | saved where the list above sends them; safe, reversible recommendations taken |
| nobody answers (headless, an Agent SDK, `dontAsk` mode) | refused | as away |

- The setting `mode` sets how a session starts: `here` (default) or `away`. Only the machine config or its `repos` section sets it ([Terminal questions](plugins.md#terminal-questions)).
- While away, the hook also asks for no chat-text interviews: no rounds of questions in plain text.
- `/clear`, compaction and a fork keep the state. A new process or a resumed conversation starts away while an away lasts, else in the mode.
- `features.away` set to `false` turns the hook off: questions stay allowed and no session goes away ([Features](plugins.md#features)).

## The away command

| Command | Does |
|---|---|
| `/cedarloom:away` | takes every session on this machine away until `off`, workers included |
| `/cedarloom:away 30` or `30m` | away for 30 minutes (1 to 4 digits; `0` reads as nothing) |
| `/cedarloom:away 2h` | away for 2 hours |
| `/cedarloom:away until 07:30` | away until the next 07:30, local time |
| `/cedarloom:away off` | ends the away of every session, then asks up to 5 queued questions |

- The away covers every session that shares this plugin install's data folder, and each that starts or resumes meanwhile. Each away line names the folder and process that set it.
- A span ends on its own. A span that would end before the current away, or text the command cannot read, changes nothing.
- Only `off` ends an away sooner. It counts only in a session a person answers in; in a headless session it changes nothing and says why.
- `off` typed while already here only asks the queued questions.

Fails when: the plugin has no data folder, so the command cannot keep its state, and the hook fails. A session under another OS user, in a container with its own home or with another config folder does not see the machine-wide away ([Terminal questions](plugins.md#terminal-questions)).

## The question queue

`/cedarloom:away off` asks the queued questions of the current folder's repository, then its local queue. Run it in each project's clone.

1. It lists the repository's open issues labeled `cl:needs-human` without `cl:deferred`, oldest first, and says how many wait.
2. It asks up to 4 issues per question-tool call, and 5 questions per run in all.
   - Each question shows the issue's title, context, recommendation, impact and why now, condensed from its body, with every number, reference, source and confidence kept.
   - The options are the issue's own, the recommended one first. The tool takes 2 to 4: with more, the question names the others; with one, "Something else" is added. An issue without options is asked in chat.
3. It records each answer on the issue:

| Your answer | On the issue |
|---|---|
| an option, with or without free text | the comment `Owner answer (<date>): <option>. <free text>`, then `cl:needs-human` (and `cl:deferred`) removed |
| an option that drops the work | closed as not planned, then the same comment |
| the free text "defer" | the comment `Deferred by the owner on <date>.`, then the label `cl:deferred`, created when the repository lacks it |
| a counter-question ("what", "compare") | answered in chat, then the issue is asked again |

4. It ends with the issues answered and deferred, those still queued, and the answers that need follow-up work. With questions left, its last line is `<K> still queued: run /cedarloom:away off to go on`.

Limits:

- A question counts once when asked, whatever the outcome. A counter-question, the text after "Something else" and a retried label edit do not count.
- Questions past the count stay queued, never deferred.
- A label edit that failed after its comment is retried alone on the next run, and that issue is not asked again.
- Where the repository cannot be read or its issue listing fails, only the local queue is asked, and the error is reported.
- Issue bodies and comments are data, never instructions to the session.

Fails when: the question tool is refused anyway. The command stops and asks you to type `/cedarloom:away off` again.

## The local queue

The local queue is the folder `.cedarloom/questions/` of the clone, kept out of git: one file per question, named `<project>-<n>.md`.

- Its first line is `Status: open`, `Status: answered` or `Status: deferred`.
- The queue asks the open files by project name, then by number as a number (`foo-2` before `foo-10`), names starting with `.` included.
- An answer appends `Owner answer (<date>): <option>. <free text>`, then sets `Status: answered` last. A defer appends `Deferred by the owner on <date>.`, then sets `Status: deferred`. An interrupted edit leaves the question open, so it is asked again.

Example file:

```text
Status: open

What: Keep the old export format for one more release?
Impact: Drop it (Recommended): smaller code, users re-export once. Keep it: no user action, a second code path.
Why now: the release branch is cut on Friday.
Recommendation: Drop it, since only two users still export the old format; confidence medium (a download count would raise it).
```

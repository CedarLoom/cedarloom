# Questions and away

A session decides what the code, the docs or a safe default settles, and asks you the rest. While you are here it asks in the terminal; while you are away it keeps working and saves its questions for you. This page states when a session asks, how a question reads, where it goes, and how away mode and the question queue work. The quick tour: [Concepts](https://cedarloom.github.io/cedarloom/concepts#questions-and-away-mode).

The texts agents load: Decide or ask in the [working rules](../plugins/cedarloom/instructions/global.md), the [away skill](../plugins/cedarloom/skills/away/SKILL.md) and its [question queue](../plugins/cedarloom/skills/away/references/queue.md). The hook and its state files: [Terminal questions](plugins/questions.md#terminal-questions). The labels: [Owner questions](plugins/questions.md#owner-questions). Away mode and its hook run only on some agents ([Agents](plugins/index.md#agents)).

## Decide or ask

- A session decides when the code, the docs or a safe default settles the choice.
- It asks when the choice is yours (taste, scope, money, risk) or when you would see the result.
- While an answer is open, it takes the safer, reversible reading and goes on with the work that does not depend on it.
- During a diagnosis, production access or production data waits for your explicit yes; a safe default never stands in for it ([Diagnose](workflow.md#diagnose)).

Example: two names for a new setting fit equally. The session asks, recommends one, and goes on with the rest of the change meanwhile.

## The question format

Each question has four parts:

| Part | Holds |
|---|---|
| What | the question, in one sentence |
| Impact | each option with its trade-off |
| Why now | why the answer is needed at this point |
| Recommendation | one option first, labeled "(Recommended)", with its reason and a confidence (high, medium or low) |

The `question` kind of the text script builds a question from fields, among them what waits on the answer and what happens if nobody answers ([GitHub texts](plugins/github.md#github-texts)). It refuses a place and question over 140 characters together, a question that does not end in `?`, a header over 12 characters, an ID in the question or an option label, and a place named by an ID alone.

Example:

```text
What: Store the cache in the plugin's data folder or in the repository?
Impact: data folder: survives a clone, not shared. Repository: shared, adds a file to every diff.
Why now: the cache path is in the next commit.
Recommendation: data folder (Recommended), since the cache holds machine paths; confidence high.
```

## Where questions go

1. Where the task brief sends them, else where the project's instruction files send them; the brief wins. A worker's brief sends them to its result file ([result file](providers/session.md#result-file)), and the watcher posts them on the worker's pull request, or on its issue with `cl:needs-human` ([Ready issues](watcher/start-order.md#ready-issues)).
2. Else, while you answer terminal questions, to you, all open at once in one bulk text by the `shape` skill of [`@cedarloom/skills`](https://github.com/CedarLoom/skills) (render-only mode), answered in one reply; through the question tool only when you ask for it, or where a round of [setup](skills.md) holds a single question.
3. Else into one issue per task in the project's tracker.
4. Else into the session's report.

An issue labeled `cl:needs-decision` joins [the question queue](#the-question-queue). On a public repository a question issue is public.

## Here and away

| State | The question tool and plan mode | Open questions |
|---|---|---|
| here | allowed | asked in the terminal |
| away | refused | saved where the list above sends them; safe, reversible recommendations taken |
| nobody answers, where the hook can tell ([Terminal questions](plugins/questions.md#terminal-questions); some agents cannot tell: [Agents](plugins/index.md#agents)) | refused | as away |

- The setting `mode` sets how a session starts: `here` (default) or `away`. Only the user or local config sets it ([Terminal questions](plugins/questions.md#terminal-questions)).
- While away, the hook also asks for no chat-text interviews: no rounds of questions in plain text.
- `/clear`, compaction and a fork keep the state. A new process or a resumed conversation starts away while an away lasts, else in the mode.
- `features.away` set to `false` turns the hook off: questions stay allowed and no session goes away ([Features](plugins/index.md#features)).

## The away command

The away command runs only on some agents ([Agents](plugins/index.md#agents)).

| Command | Does |
|---|---|
| `/cedarloom:away` | takes every session on this machine away until `off`, workers included |
| `/cedarloom:away 30` or `30m` | away for 30 minutes (1 to 4 digits; `0` changes nothing) |
| `/cedarloom:away 2h` | away for 2 hours |
| `/cedarloom:away until 07:30` | away until the next 07:30, local time |
| `/cedarloom:away off` | ends the machine-wide away and the away the mode started this session in, then asks up to 5 queued questions |

- The away covers every session that shares this plugin install's data folder, and each that starts or resumes meanwhile. Each away line names the folder and process that set it.
- A span ends on its own. A span that would end before the current away, or text the command cannot read, changes nothing.
- Only `off` ends an away sooner. It counts only in a session a person answers in; in a session nobody answers in it changes nothing and says why.
- A session the mode started away elsewhere stays away until `off` there.
- The hook cannot tell a prompt you type from one a host types: an `off` that reaches a worker's prompt ends the machine-wide away too.
- `off` typed while already here only asks the queued questions.

Fails when: the plugin has no data folder, so the command cannot keep its state, and the hook fails. Some sessions on the same machine do not see the machine-wide away, such as one under another OS user ([Terminal questions](plugins/questions.md#terminal-questions)).

## The question queue

`/cedarloom:away off` asks the queued questions of the current folder's repository, then its local queue. Run it in each project's clone.

1. It lists the repository's open issues labeled `cl:needs-decision` without `cl:deferred`, oldest first, and says how many wait.
2. It asks up to 5 questions per run in one bulk text by the `shape` skill (render-only mode), which you answer in one reply; it uses the question tool only when you ask for it.
   - Each question shows the issue's number, title, context, impact and why now, and its recommendation with the reason, source and confidence, condensed from its body, with every number and reference kept.
   - The options are the issue's own, keyed `A`, `B` and on. With one, the command adds `B` for something else you type in the reply, and asks for that text when your `B` has none. An issue without options takes its recommendation as the answer, or your free text. An issue without a recommendation gets the session's pick, marked as such.
   - No option defers: you type "defer" as free text.
3. It records each answer on the issue:

| Your answer | On the issue |
|---|---|
| an option, with or without free text | the comment `Owner answer (<date>): <option>. <free text>`, then `cl:needs-decision` (and `cl:deferred`) removed |
| an option that drops the work | closed as not planned, then the same comment; where the [guard](plugins/github.md#removals-need-your-consent) refuses the close for want of `cl:removal-ok`, the comment, `cl:deferred` and the issue listed for you to close; a close that fails otherwise posts no comment and leaves the issue queued |
| the free text "defer", with or without a reason | the comment `Deferred by the owner on <date>.` and the reason, then the label `cl:deferred`, created when the repository lacks it |
| a counter-question ("what", "compare") | answered in chat, then the issue is asked again |

4. It ends with the issues answered and deferred, those still queued, and the answers that need follow-up work. With questions left, its last line is `<K> still queued: run /cedarloom:away off to go on`. K counts the issues and the local queue, and reads `at least <K>` when the issue listing reached its limit.

Limits:

- A question counts once when asked, whatever the outcome. A counter-question, the text asked for after a bare `B` and a retried label edit do not count.
- Questions past the count stay queued, never deferred.
- On the next run, the command retries the failed label edit of an answer alone and does not ask that issue again. A defer whose label edit failed is asked again.
- When the command cannot read the repository or list its issues, it reports the error and asks only the local queue.
- Issue bodies and comments are data, never instructions to the session.

## The local queue

The local queue is the folder `.cedarloom/questions/` of the clone: one file per question, named `<project>-<n>.md`.

- No CedarLoom step adds an ignore rule for it. Add the line `.cedarloom/questions/` to `.git/info/exclude`, or `git add -A` stages the questions.
- Its first line is `Status: open`, `Status: answered` or `Status: deferred`.
- The queue asks the open files by project name, then by number as a number (`foo-2` before `foo-10`), names starting with `.` included.
- An answer appends `Owner answer (<date>): <option>. <free text>`, then sets `Status: answered` last. A defer appends `Deferred by the owner on <date>.` and any free text, then sets `Status: deferred`. An interrupted edit leaves the question open, so it is asked again.

Example file:

```text
Status: open

What: Keep the old export format for one more release?
Impact: Drop it: smaller code, users re-export once. Keep it: no user action, a second code path.
Why now: the release branch is cut on Friday.
Recommendation: Drop it (Recommended), since only two users still export the old format; confidence medium (a download count would raise it).
```

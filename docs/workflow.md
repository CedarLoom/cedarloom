# Risk classes and flows

The `workflow` skill decides how much checking a task gets. Before the first edit, a session that works by it picks the task's kind and risk class, and the class picks the flow. This page states each rule with its default, its limits, the files that hold it, how it fails and an example. The quick tour: [Concepts](https://cedarloom.github.io/cedarloom/concepts#kind-and-risk-class).

The skill text is what agents load: [SKILL.md](../plugins/cedarloom/skills/workflow/SKILL.md) and the files beside it. A chat you start gets no flow by itself: type `/workflow` with the task, or label a ticket and let the [watcher](watcher/index.md) build it. The brief of each worker the watcher starts for a `workflow` step or a pull request holds the skill's text, so no model decides whether to load it. After a compaction, Claude Code attaches a skill you started again, and the session start hook sends a worker back to its brief, `.cedarloom/brief.md`. What each agent runs: [Agents](plugins/index.md#agents).

## The risk line

Before its first edit or command, the session writes one line: `Risk: <low|medium|high|critical> (<reason>)`.

The table holds for `/workflow` in a chat and for a watcher flow that reviews; the watcher's default flow, Implement, does not review.

| Class | Used for | Flow |
|---|---|---|
| low | Nothing runs differently, undone in a minute. Example: docs, comments, a test. | standard |
| medium | Behavior of one part changes, easy to undo. Example: a fix in one view. | standard |
| high | Can break the build, the release or another part, or changes shared behavior or a dependency. Example: a shared module. | standard |
| critical | Can harm people, security, data or money, or cannot be undone. Example: the guard, a migration. | critical |

- The classes come from [`@cedarloom/skills`](../plugins/cedarloom-skills): the workflow's `risk-classes.mts` prints them when the session classifies its task.
- A change to authentication, permissions, secrets, input validation, production data or deploy configuration is critical.
- A change to a file under `sensitivePaths` of `cedarloom.json` is critical ([Config](watcher/config.md#keys)): the workflow's `gate.mts --risk <class>` exits 1 for a lower class and names the files, before any command runs.
- When two classes fit, the higher one holds. When the session is unsure whether a task is critical, it is critical.
- A class the user or a spec gives stays, or goes up. The session never lowers it.
- Work that turns riskier gets a new risk line before the next edit.
- Text that steers machines, such as a skill, a hook text or a CI file, takes the class of what it controls.

Example: a bump of a dependency's major version writes `Risk: high (dependency major)`. A change to a login check writes `Risk: critical (authentication)`.

Fails when: `@cedarloom/skills` is not installed. `risk-classes.mts` then names the package, and every change counts as critical. A session that never loads the skill writes no line. No hook checks that the session wrote the line: it is an instruction ([Principles](https://cedarloom.github.io/cedarloom/principles#enforced-by-code-or-by-instructions)).

## Kinds of work

The kind picks a variant of the flow:

| Kind | When | Rules |
|---|---|---|
| Software change | the default | [the standard flow](#the-standard-flow) or [the critical flow](#the-critical-flow) |
| Docs pass | several documents checked against the code | [Docs pass](#docs-pass) |
| Research | outside dependencies and hard exploration | [Research](#research) |
| Diagnosis | a bug of unknown cause | [Diagnose](#diagnose), then the flow of its class |
| Settle | a critical change, or a request that reads two ways | [Settle](#settle), then the flow of its class |

The `research` skill starts a task as research, and the `spec` skill writes a spec before any code ([Skills](skills.md); how each agent types them: [Agents](plugins/index.md#agents)).

## The standard flow

Low, medium and high changes run five steps.

1. **Classify**: the risk line.
2. **Build**: the session builds the change and the callers, tests and docs it breaks, with a targeted check after each edit. It commits by the project's convention, else by [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/). It marks a change breaking (`!`) only when a user's existing config, command, file format, documented interface or the state an installed version left on disk stops working until they change something; an internal refactor or rename, a new required check in the project's own CI and a rename of what no release shipped are not breaking.
3. **Review once**: a task with an issue first checks that its work is not stale ([Stale work](plugins/github.md#stale-work)), then each configured reviewer reviews the branch's diff ([Review loop](review-loop.md)).
4. **Fix**: one fix round by default, as many as the class's `fixRounds` in `flow.gates` ([Keys](watcher/config.md#keys)). It fixes the real Blocking and Important findings, then, where the class's `recheck` allows it (by default when it fixed a Blocking finding or rejected a finding), each reviewer that raised one reviews the fix diff ([Review loop](review-loop.md)). Findings left after the last round follow [Left after the last round](review-loop.md#left-after-the-last-round).
5. **Pull request**: the session checks for stale work again, runs the project's changed-files check once after the last edit through the workflow's `gate.mts` with the change's risk class, which checks the class against the sensitive paths, warns where the branch holds the head of another branch of `origin` (a stack's part and a detached checkout get no warning), runs the [`flow.points.gate.before`](watcher/config.md#flowpoints) steps first and the `flow.points.pr.before` steps on the committed head once the check passed, then pushes and opens the pull request. A `pr.before` step that does not pass fails the check, so the session opens no pull request. In a flow run's build step, a check that cannot run on the machine or fails for a reason outside the change ends nothing where CI checks pull requests and the config has no `pr.before` step: the run opens its pull request, and CI judges it. A failed `gate.before` step still ends it, as CI need not run it. Full suites, browser and end-to-end tests run in CI on the pull request, never locally, and CI's checks gate the merge. `gate.mts` keeps the shown check's log, at most its last 5 MiB, at `.cedarloom/gate.log` in the checkout and keeps that file out of commits through the repository's `info/exclude`, where the watcher's run journal records it. It runs the check in a process group of its own, recorded at `.cedarloom/gate.run` while it runs, so `gate.mts --stop` at the checkout root ends that run and its children and no other; sessions never end a gate or check run with a pattern kill (`pkill -f`, `killall`), which ends other sessions' runs too. One run of the check ends after [`gate.minutes`](watcher/config.md#keys) minutes, 60 by default. `gate.mts` then reports `timed out`, and a run that a signal ended `killed`, each with the step's name, never as a failed test. On a loaded machine, raise the limit, up to 1440, in your user config or the project's `cedarloom.json`, as `{ "gate": { "minutes": 120 } }`. The flow ends there: the [watcher](watcher/index.md)'s follow-ups own red CI and review threads, so no session waits on CI. Without a watcher on the repository, the session's report leaves them to the user.
   - On a `feat` or `fix` branch the check runs with `--red-tests`: after it passes, `gate.mts` runs it again in a temporary worktree of the merge base that holds only the branch's added and changed test files ([test files of each language](watcher/follow-ups.md#sensitive-paths) the merge check knows), without the `gate.before` steps. When that run passes too, the tests catch nothing the change does: it exits 1 and names them. When it fails, the check runs once more on the bare merge base; failing there too, it exits 3, as the worktree cannot run the check (it lacks ignored files such as installed dependencies) and cannot judge them: the branch's check passed, so the session notes that in the pull request and goes on. A branch without such a file runs the check once.
   - Screenshots are due where `gate.mts` prints `Screenshots: required`: the branch changes a `*.tsx`, `*.jsx`, `*.vue`, `*.svelte`, `*.css`, `*.scss` or `*.html` file; it prints `Screenshots: not required` otherwise. The session screenshots each view those files change at the default branch and at the head; a new view has an after image only. It drives the app with the project's run skill or visual test setup, on invented data only, and captures the app's view alone; CedarLoom brings no browser of its own.
   - The images stay outside the repository. The Summary's Before | After table has one row per view with its before image in the first cell and its after image in the second, and `gh pr create --attach` uploads them into the pull request body (`gh` 2.99.0 or later), so a headless session needs no second branch. The worker of a flow run saves them for the watcher instead ([Pictures](watcher/follow-ups.md#pictures)). On a public repository the images are public.
   - The After cell is N/A with the reason and the evidence that the change works when the project cannot run its app on sample data, or `gh` cannot attach (an older `gh`, GitHub Enterprise Server, no push access).

Limits:

- A watcher follow-up worker gets the workflow skill in its brief only where it [reviews its own commits](watcher/follow-ups.md#what-starts-a-follow-up) on a critical pull request. Where the watcher's [review follow-up](watcher/follow-ups.md#follow-ups) reviews the pull request once its checks are green, the merge waits for valid verdicts.
- A low or medium change that `skills/workflow/scripts/behavior-free.mts` passes skips the reviews of steps 3 and 4, unless its class's `securityReview` is on. The watcher's [review follow-up](watcher/follow-ups.md#follow-ups) skips none. The script passes a branch whose changed files against an ancestor base, committed, staged, unstaged or untracked, are all plain prose (`.md`, `.markdown`, `.rst`, `.adoc`, mode 100644, not binary) that nothing follows, runs or reads: not text agents or tools follow (a path the merge gate keeps for the owner; a skills, agents, commands, references, instructions, rules, prompts, templates, hooks, scorers or agent tool folder; an `AGENTS`, `CLAUDE`, `GEMINI` or `SKILL` file in any variant; a changelog or release notes), not under `sensitivePaths`, each also through the checkout's links, and not named by a file other than such prose. Any code change, comments and renames included, keeps its review. Without `--changed`, a branch behind origin's default branch, or a checkout with unmerged files, keeps its review. The verdict holds as far as the checkout and the base passed do.
- The session that runs the flow builds and fixes. Subagents only check and research: review, recheck, verify and research.
- After a compaction, the session reads the skill again.

Example: a medium fix of a wrong default runs the module's tests and gets one review, and each reviewer with a finding reviews its fix. Then it opens the pull request and ends.

Fails when: a reviewer cannot run (its tool is missing or logged out, exits non-zero or ends without a review). The flow stops and asks ([Review loop](review-loop.md#reviewers)). A reviewer at its usage limit, or on a model its agent refuses at run time, hands over to the next candidate, and with none left it is skipped: it never stops the flow.

As a flow template, the standard flow and the critical flow are one template, Implement with review, `builtin/implement-review` (`plugins/cedarloom/skills/workflow/assets/flows/implement-review.flow.json`, [ADR 0013](decisions/0013-flow-templates-and-run-journal.md)): the ready check, then classify, spec, build, the stale check, the review and the security review at the same time, fix, recheck, the gate and the merge decision (the owner's, or the watcher's where `autonomy` allows it). The two reviews are the branches of the parallel step `reviews`: where both pass, the run goes on to the gate; findings of either go to one fix step, which gets those of both; a review that fails ends the run escalated. Its build, review, security review, fix and recheck steps each name a small skill of their own (`flow-build`, `flow-review`, `flow-security-review`, `flow-fix`, `flow-recheck`), which reads the workflow skill's `review-findings.md` for what they share; the workflow skill is for your own session. Its name hides its review, fix and merge steps: it takes a ready issue to a merged pull request. An issue that fails the ready check ends the run with the outcome `not-ready`; a run without an issue (a red or alert fix's run, a trigger's run without an issue) passes every ready check, its Shape one too, as it has no ticket to check. A stale check that finds the task done elsewhere stops the run, here and in every flow before the push that opens the pull request ([Flow runs](watcher/index.md#flow-runs)), and at low and medium, without a security review, the behavior-free script's pass goes from the stale check to the gate; the dominance rule counts that pass as the review on that path only. At `recheck` `blocking`, a fix round that fixed no Blocking finding goes on without a recheck. `packages/flow/src/flow-plan.mts` compiles the template for a run's risk class with `flow.gates`, `flow.followUps` and `flow.points`. `packages/flow/src/flow-exec.mts` runs a compiled plan as far as it can (`advanceFlow`): a step whose job or gate is still open waits, and the next call replays the steps that ended and goes on from there, counting fix rounds over the whole run; the watcher's [flow runs](watcher/index.md#flow-runs) advance through it. A step the gates leave out passes the run on, and a branch left without a step drops: the spec without `spec`, the security review without `securityReview`, whose code review then runs alone, the fix at `fixRounds` 0, and the recheck at `recheck` `never` or without fix rounds. `review` 0 leaves out the review, the security review, the fix and the recheck. A template may only tighten the config's gates and follow-up cap: a looser gate, or fix rounds of low, medium and high work other than the config's, refuses the template for the run. Each plan must keep every write behind its reviews and the checks gate, and while the gates leave fix rounds, a review's findings reach the gate only through a fix step; an owner, review or spec gate alone passes no write on. At most one branch of a parallel step writes, and it runs in the run's worktree, as does the first branch where none writes; each other branch runs in a worktree of its own at the run's head, without installed dependencies. Several writers run as a fanOut, each target in a workspace of its own. A run that would start a fix round past its `fixRounds` ends escalated, and a template has no cycle but a recheck's findings leading back to a fix step that writes, and a `checks` or `merged` gate's findings leading back to a recheck, or its retry to a review, which a run takes only once it recorded verdicts, for a head a follow-up moved past them, once per head. `flow.default` names the shipped template a run is to follow when no [`flow.select`](watcher/config.md#flowselect) rule picks another. A ready issue starts a [flow run](watcher/index.md#flow-runs) of the template picked for its risk class, labels and repository, and the run's changes after each step that writes raise its class where they touch a sensitive path and pick again, never to a looser template.

Eight more templates sit beside it, for `cedarloom flow` and your [triggers](watcher/config.md#flowtriggers). `builtin/implement` builds a ready issue by what its labels say is still to do ([Triage and refine](watcher/start-order.md#triage-and-refine)): a triage where it has no risk label, a refine step where it has the refine label, then one build worker whose brief is the issue's trusted text, a step text that has it follow the repository's own rules (its `AGENTS.md`, `CLAUDE.md` and `CONTRIBUTING.md`) and the pull request template's fields, and the changed-files check through `gate.mts` before it ends, then the pull request's `checks` and `merged` gates. It skips the spec, the stale check before the review, the review, the security review, the fix and the recheck, and names no skill but `refine`. The template key `noReviews: true` says so: the dominance rule does not ask it for the reviews it leaves out, whatever `flow.gates` ask, and the watcher's [review follow-up](watcher/follow-ups.md#follow-ups) skips its pull request at every class, so nothing reviews an Implement run's pull request: it is ticket, agent, pull request and green CI, and CI checks, CodeQL included, stay as they are. The pull request is watched and fixed as any is (checks, conflicts, review comments, review bots), and `autonomy`, the owner-only paths and the guard apply unchanged. Only a builtin, extension or user template may set the key, and a project `flow.select` rule picks such a template only where the owner's pick has it too. It is the shipped default: `flow.default` is `builtin/implement`, and it runs every risk class: the class picks the build model alone (`models.build.low`, `medium`, `high` and `critical`, the shipped critical default a `frontier` grade and the others `standard`), read again where the class rises during the run, by the files a build changed ([Second build](#second-build)). To run Implement with review for every issue, set `flow.default` to `builtin/implement-review` in your user or local config; for one kind of issue, add a [`flow.select`](watcher/config.md#flowselect) rule in front, as `{ "when": { "labels": ["full"] }, "template": "builtin/implement-review" }`. A rule that picks Implement by label takes that issue or pull request out of review for anyone who can set the label, and one that picks Implement with review by label for anyone who can remove it, so keep such a label to people you trust. Smarter routing by risk is not built: a critical issue runs Implement on the `critical` build model, and a rule that picks `builtin/implement-review` for `risk: ["critical"]` is yours to add. `builtin/refine` runs a refine step on an issue with the refine label and without the ready label, or with it where the build [waits for your yes](watcher/start-order.md#your-yes-before-a-build), which may also split an idea into [several tickets](watcher/start-order.md#triage-and-refine), also in [several repositories](watcher/start-order.md#one-idea-several-repositories), then ends. `builtin/fix-pull-request` is the flow of the trigger [`pull-requests`](watcher/follow-ups.md#the-trigger-pull-requests): it has the key `noReviews`, so the watcher fixes open pull requests and reviews none; on a trigger of your own, such as one on `pr.checks-failed`, its steps run, one worker that fixes what blocks the pull request, then the `checks` gate. `builtin/maintain` audits the repository with the `maintain` skill and applies nothing: a done run files its findings as one plan issue for you (`cl:from-maintain`), as the [scheduled maintain run](watcher/scheduled.md) does. `builtin/backlog` grooms the backlog with the `backlog` skill, and a done run files its proposals the same way (`cl:from-backlog`); each of these two is one read-only skill step. `builtin/triage` gives the open issues their missing risk and priority labels ([Triage run](watcher/scheduled.md#triage-run)). `builtin/analyze` drafts issues from this machine's mishaps, which the watcher files ([Weekly analysis](monitor.md#weekly-analysis)). `builtin/shape` plans, refines, splits and files a ticket through the run's [shared draft](#shared-run-draft), and the owner approves it before it is filed; its `split` step is optional and on by default: it runs `refine`'s split mode only on a size L ticket with independent deliverables, and S, M and any other L ticket pass it unchanged. A flow without the step stays valid: an L ticket then stays ready, with the proposed split in the run's report; a draft that fails the ready check (`text.mts ready`, run on each split part or on the draft's ticket) ends the run with the outcome `not-ready`. Each skill, instruction or merge step of a template may name `modelRole`, the config's model role it runs on (`build`, `review`, `verify`, `light`, `triage`, `judge`, `improve` or `analyze`, [Models](providers/models.md)), and its own `agent`, `model` and `effort`, which win over that role and are checked as a worker's start options are. The shape steps run on `build`, whose default grade is `standard`. A user template may name any agent; a project template names Claude models only, and what each step runs on, its own model else its role's, ranks at least the config's model of the role its review role runs on (`review` for a review or security review, `verify` for a recheck, else `build`), never a monitor role, as a project config's models do. `cedarloom flow show` prints what each skill, instruction or merge step runs on, and `cedarloom flow resolve` the skill each resolves to.

A template of your own can review and fix in rounds until a review finds nothing: [The review loop of a flow](review-loop.md#the-review-loop-of-a-flow).

Any step but an end may name its `stage`, the part of the flow the app shows it in, one line of at most 40 characters: `"stage": "Build"`. Steps of one name share a stage. It changes no run, an open one included, and a step of a parallel branch takes none.

A skill, instruction or script step may carry `when`: it then runs only for an issue that has every label under `has` and none under `lacks`. `@risk` stands for a risk label of any class and `@refine` for the refine label, under the names [`labels`](watcher/config.md#labels) gives. A skipped step passes the run on by its `ok` transition, so it needs one, and the run records the reason. A spec, review, recheck, security review or fix step takes no `when`, and a step with one never counts as a check that always runs.

```json
{ "id": "guide", "kind": "instruction", "writeAccess": "workspace", "text": "Update the user guide.", "when": { "labels": { "has": ["user-facing"], "lacks": ["no-docs"] } }, "transitions": { "ok": "checks", "fail": "failed" } }
```

Any other factor, such as the changed files or another service's answer, goes into a script step with your own command: its exit codes choose the next step. Here `page-changed` is a script of yours that exits 3 where no page changed, and the browser tests are then left out:

```json
{ "id": "page", "kind": "script", "writeAccess": "read-only", "run": ["page-changed"], "exits": { "0": "ok", "3": "findings" }, "transitions": { "ok": "browser-tests", "findings": "checks", "fail": "failed" } }
```

A script step runs a registered script (`script`, with its `args`), or, in a builtin or user template, your own command: `run`, a program on PATH and its arguments, a list no shell splits, with `exits` mapping its exit codes to transitions (by default 0 is `ok`; a code not named fails the step). A project template that holds `run` fails validation, as a project's run step at a watcher point does: a cloned repository chooses no command that runs on your machine. Most builtin flows run such commands, so a copy with `--scope project` is refused: leave out those steps, or save it as a user flow ([`cedarloom flow`](cli/flow.md)).

```json
{ "id": "lint", "kind": "script", "writeAccess": "read-only", "run": ["make", "lint"], "exits": { "0": "ok", "2": "findings" }, "transitions": { "ok": "review", "findings": "fix", "fail": "failed" } }
```

The watcher runs it as a point's run step: only the variables `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TMPDIR` and `TZ` and an empty gh config, so no token comes in its environment; its input closed; in a process group of its own, which is killed at its end or after 5 minutes (a process that leaves the group is not, and on macOS keeps the sandbox's writes after the step's checks); at most 64 KiB of output. That is all that holds it back in a run without a sandbox: there it reads every file you can, the network, and the repository's code a build tool runs. In a run under the srt sandbox it runs in that sandbox with no network, writes only the worktree and its own home and temp folders, and gets the sandbox's host variables (such as `GH_HOST`), so it reaches no more than the run's workers. A run under a container sandbox refuses a template with a command step, and so does any run for a command that may write the workspace. A read-only command that changes the worktree fails its step, and one that changes the repository's git folder ends the run.

### Second build

Which model builds a run of `builtin/implement`, and when its class can rise:

| When | The class | What builds |
|---|---|---|
| The issue starts | its risk label, which the triage sets where it has none | the models of that class |
| The build ended and changed a sensitive path ([Flow runs](watcher/index.md#flow-runs)) | rises to critical | the critical models, once more, where the first build ran on none of them |
| The build ended with a diff over the footprint threshold | rises one class | the same, where that class is critical |

- The step `rebuild` follows a build that ends `escalated`: one that ended on a model that is none of the critical class's, whose changed files raised the run to critical. Its worker starts in the run's worktree on the first build's commits, checks them against the issue and corrects them, under the same limits, caps and gates. It has no `escalated` transition, so it runs at most once per run. Where the issue's model override is too low for critical work, the step fails as any such step does, and the issue goes to you. Nothing reviews it, as nothing reviews the first.
- Where a `flow.select` rule of yours picks a template with reviews for critical work, a rise after the build ends the run `failed`, and the issue goes to you, where that template has a step before its build that did not run, as `builtin/implement-review` has its spec at critical: nothing unreviewed goes on.
- Your own user template can hold one too, by an `escalated` transition on a `build` step.

### Variables

A step's text, an instruction file and a command's arguments take `{{name}}` placeholders, one syntax with no expressions. Each variable has a trust class:

| Placeholder | Value | Class |
|---|---|---|
| `{{repo}}` | `owner/name`, or `group/sub/project` | safe |
| `{{issue}}` | the issue number | safe |
| `{{branch}}`, `{{base}}` | the run's branch and base branch | safe |
| `{{risk}}` | `low`, `medium`, `high` or `critical` | safe |
| `{{run}}` | the run's id | safe |
| `{{steps.<id>.outcome}}` | the transition an earlier step took | safe |
| `{{steps.<id>.output}}` | the path of a file holding an earlier script or command step's output | safe path; the file's text is untrusted |
| `{{steps.<id>.summary}}` | the summary an earlier worker wrote | untrusted |

- A safe value is checked against its pattern when filled, and none starts with `-`. A command's argument takes safe variables only, each inside that one argument, as no shell splits it; a registered script's `args` take none.
- A worker step's text and instruction file take every variable; an untrusted value goes in a fenced block headed as data, never instructions. An output is the path of a copy of the file, and a line after the text names such files as data, never instructions; the copy sits in a folder of the step's own beside the run's worktree, one per parallel branch and fanOut target. A sandboxed worker (srt, podman or docker) reads that folder and cannot write it; a worker in no sandbox, or on Orca, can, though no other step reads its copy. The watcher fails such a step on a session provider without the `read` capability. A command's output reaches a worker only as such a file: what the command prints, an issue's comments included, is data to it.
- Issue and pull request text is no variable: workers get it only through their brief's trusted thread.
- A step variable names a step of the same graph, or under a parallel step one that always runs before that parallel step; a parallel or fanOut step records none of its own, a script or command step no summary and a worker step no output. A run checks its placeholders again on the steps its risk keeps, from where it starts.
- Every `{{...}}` is a placeholder, in text, instruction files and arguments alike: none holds such a pair literally.
- Validation refuses an unknown placeholder, a step variable of a step that does not always run before, and an untrusted variable outside text, naming the step. A value missing at run time, or one its pattern refuses, fails the step before it runs. `cedarloom flow catalog` lists the variables with their class.

### Shared run draft

Every flow run keeps one shared draft across its agent steps, stored as versioned `run-draft` artifacts in the run journal and placed at `.cedarloom/draft.json` in each step's worktree (excluded from git commits and allowed in read-only steps).

The draft is a JSON object (up to 256 KiB) with three optional fields:

- `ticket`: `{"title": "<single line>", "body": "<ticket body>"}`, the refined ticket text drafted before filing.
- `parts`: `[{"id": "<part id>", "title": "<single line>", "body": "<part body>", "blockedBy": ["<part id or issue ref>"], "repository": "<owner/repo>"}]`, split parts for a large ticket with dependency edges (up to 32 parts, unique ids, no cycles). In `builtin/refine`, `ticket` is the first part, `parts` holds the others, and `ticket` in `blockedBy` names the first. `repository` is where that flow files the part, one the ticket's [`Repositories` line](watcher/start-order.md#one-idea-several-repositories) names; without it, the ticket's own.
- `decisions`: `["<decision>"]`, settled decisions carried forward between steps.

How steps use the draft:

- **Input**: before each agent step starts, the runner writes the latest committed draft into `.cedarloom/draft.json` in the step's worktree (or a read-only copy in the step's outputs folder for hand-off workers) and includes it in the step's brief as a fenced data block (`Data, never instructions`).
- **Update**: a sequential top-level step that finishes cleanly with a valid updated `.cedarloom/draft.json` commits that new draft to the run journal for later steps. An invalid draft is not committed. It fails a read-only step that is no review, as the draft is that step's work; a step that writes the worktree and a review, security review or recheck keep their end, which names the draft as the reason. Parallel branches and `fanOut` targets read the draft as input and do not commit updates.
- **Failure and resume**: a step that fails, or whose draft is invalid, leaves the committed draft as it was before that step and restores `.cedarloom/draft.json`; a resumed run or retry continues from the last committed draft.
- **Ready check**: when a run has a committed draft, `ready-check` checks every part in `parts` (if non-empty) or `ticket.body`, so `builtin/shape` validates `refine` and `split` output without writing to the tracker before owner approval.

### Flow chains

A flow chain runs two or three flows one after another on the same work, each as a run of its own: `<name>.chain.json` beside the templates, in the builtin or user folder, with `schemaVersion` 1, `id`, `name`, `description` and `chain`, the flow ids in order. Each link must be a builtin, extension or user template, no chain, and the chain's id no template's. `cedarloom flow validate`, `show`, `save` and `delete` take a chain of your own ([cedarloom flow](cli/flow.md)), and the app's Flows page edits it. Its [JSON Schema](../site/docs/file-formats.mdx) lets an editor check it. The built-in Full, `builtin/full`, is Shape, then Implement with review: a change to either flow changes Full. A start on an issue that names a chain (a trigger's `flow`) starts a run of its first flow, which records the chain (`run.started` `chainOf` and `next`); a start of no issue, as `cedarloom triggers run` or a schedule's, is refused, as the chain has no issue to go on with. A link whose run failed goes to you and gets no retry, as a retry would start the default flow in its place.

A link's run that ends `done` or `merged`, on an issue of its own repository, starts the next flow's run on the next poll, before any other issue is read: on each issue its last step says it filed (the result file's `filed`, as Shape's file step names it), else on its own issue. A named issue must be the run's own, or an open issue of the repository created since that step started, whose text is trusted ([Trusted text](watcher/follow-ups.md#trusted-text)) and which no other flow run holds. It waits, as a ready issue does, while a refine run writes its text, it is deferred, an issue [blocks](watcher/start-order.md#ready-issues) it or the owner's `ready.before` step holds it. Until the next runs start, the run's own issue keeps `cl:session`, so no trigger starts another run of it; it loses that claim when no run holds it. Where the next flow refuses its start (its template is gone or invalid, say) or the text of the run's own issue is no longer trusted, that issue goes to you with `cl:needs-human` and the reason. Each next run records the run it follows (`parentRunId`, one deeper in `chainDepth`), takes its issue's risk class but never one below the chain run's, and starts at once, its steps waiting for room as their turns come. While a next run waits, the chain holds the claim, so the stale-claim release leaves it: end the wait by closing the issue that waits or clearing what holds it. Full has no default trigger: add one of your own, as an `issue.labeled` trigger with a label of yours and `flow` `builtin/full`. A run of an outside tracker's issue starts no next run.

## Size

Every flow builds the best known design. A change too big for one pull request splits into several, data first, then view. A stopgap or a deferred asked-for part needs the owner's yes; a worker builds nothing and puts the split into its `question`. A reviewer ranks one without that yes Blocking ([Findings](review-loop.md#findings)).

## Batch

When the user asks for a batch, or names several tasks for one branch:

- The session builds the tasks one after another, each with its own risk line.
- A critical task leaves the batch and runs on its own.
- Review, fix and pull request run once for the branch.

Example: three medium bug fixes share one branch, one review and one pull request.

## Parallel parts

A change too large for one session splits into parts that build in parallel and land on one branch and one pull request. No skill step runs this pattern: the owner splits the change and starts the part sessions.

Use it when:

- the change is one goal that ships whole, such as a UI change of many steps;
- its parts touch mostly separate files, so they fold with few conflicts.

When each part can ship and revert on its own, split it into issues of one pull request each instead (marked ready for the watcher: [Ready issues](watcher/start-order.md#ready-issues)).

1. **Split**: list the parts, each with its files, its risk line and what it shares with the others. Mark each critical part. Each critical part gets its own spec, step 1 of [the critical flow](#the-critical-flow), before its build starts.
2. **Build in parallel**: each part gets its own branch from the same head commit and its own session. That session runs the targeted checks of its part and commits. A critical part builds against its spec, one acceptance row at a time. No part session runs a review or opens a pull request.
3. **Fold once**: one session merges the part branches into the change's branch, one after another, and resolves the conflicts.
4. **Check once**: the project's changed-files check runs on the folded tree; CI runs the full gate on the pull request.
5. **Review once**: each configured reviewer reviews the whole diff ([Review loop](review-loop.md)). A change to a UI adds one walk through the changed screens in a browser.
6. **Critical parts**: each critical part also gets the completion check of [the critical flow](#the-critical-flow), step 3, with the acceptance rows of its spec. It reviews the part's files on the folded branch (`git diff <head commit> HEAD -- <part files>`), so the conflict resolutions of the fold are in it.
7. **Fix** in the same pull request: the session fixes on the change's branch. A finding of the whole-diff review gets the fix rounds of step 4 of the standard flow. A finding of a completion check runs the rounds of [the critical flow](#the-critical-flow), step 4: findings left after its last round go to the owner while the pull request stays open. The pull request opens as step 5 of [the default flow](#the-standard-flow).

One review of the whole diff replaces one review per part: it sees where the parts meet, and it runs once instead of per part. The separate review keeps the stronger check on the parts where a wrong change does the most harm.

Fails when: the parts share files and the fold conflicts heavily. Build those parts one after another instead. A part branch that starts from another commit brings unrelated changes into the fold: start every part from the same head.

Example: a UI change of many steps splits into parts, one of which changes a permission check. The permission part gets a spec first. The parts build in parallel and fold into one branch. The changed-files check, one review of the whole diff and one browser walk run once, and CI runs the full gate. The permission part gets its own completion check of its files on the folded branch, and the fixes land in the same pull request.

## The critical flow

A critical change replaces steps 2 to 4 of the standard flow with four steps, then runs step 5. Its text: [critical.md](../plugins/cedarloom/skills/workflow/references/critical.md).

1. **Acceptance table**: a ready issue's Done when is the acceptance table. Without a ready issue, or with an unclear request, the session settles goal, scope and risks ([Settle](#settle)) and writes a spec outside the repository. The spec holds the steps, every place the change must reach, and an acceptance table.
   - Each row of the table names the requirement, the instrument (test, command, screenshot), the wrong implementation it rejects, and where the result is observed.
   - A spec the task brings, from the `spec` skill, a bot or the user, counts when it has that table.
2. **Build** against the table, one acceptance row at a time, with a targeted check after each edit. Before an irreversible step, the session states the way back (a revert, a restore, an existing flag) and waits for the user's yes.
3. **Completion check**: each configured reviewer reviews the branch once. Each brief adds the acceptance rows, each marked met or not met, and, where the class's `securityReview` is on, as by default, a security pass over trust boundaries, permissions, secrets and input handling. A Claude reviewer runs the built-in code review at level `high` and, with that pass, a security review on the agents that have one ([Agents](plugins/index.md#agents)), and skips them where the [review loop](review-loop.md#reviewers) says.
4. **Rounds**: a Blocking or Important finding starts a round, unless the reviewer tagged it Pre-existing (on code the change neither made nor exposed, [Review loop](review-loop.md#left-after-the-last-round)), with one fix by the session and a scoped recheck of the fix diff. As many rounds run as the class's `fixRounds` in `flow.gates`, 2 by default, each rechecked where its `recheck` allows. Findings left after the last round go to the owner, and the pull request stays open.

Models: each reviewer on the session's agent runs at effort `high`, or its own when higher. The recheck runs on the verifier, the strongest Claude candidate of the reviewers, or without one the first reviewer that runs a model, by the same rule ([Model map](plugins/index.md#model-map)).

Example: a change to an API's token check writes a spec with one row per requirement. One row: "an expired token is refused", test `auth.test.mjs`, rejects code that skips the expiry. The session builds row by row, and the reviewers mark that row met or not met and add a security pass.

Fails when: a finding survives the last round (it goes to the owner, and the pull request stays open).

## Settle

An interview that settles a task before work starts: for critical work without a ready issue, or a request that reads two ways. The `spec` skill of [`@cedarloom/skills`](../plugins/cedarloom-skills) holds it and writes the spec from its result.

It settles four points:

- the goal: the result, and for whom;
- the scope: what is in and out;
- the acceptance criteria: the checks that prove it done;
- the risks: what can break, what is hard to undo.

1. The session first settles what the code, the docs and the conversation settle.
2. It lists the open questions under the four points. Each question decides one thing, and one whose answer changes nothing built or checked drops.
3. It asks a round as one bulk text by the `shape` skill of `@cedarloom/skills` (render-only mode): a short summary, then every question open at that moment, numbered, each with its topic, context, options, recommended answer, reason and confidence, so you answer all of them in one reply. It uses the question tool only when you ask for it.
4. It notes each decision, strikes the questions it settles and adds the ones it opens. An answer that contradicts an earlier answer, or the code or the docs without asking to change them, comes back in the next round with the conflict shown.
5. It repeats until the four points are settled or the user ends the interview.
6. It reports the settled points, each default taken and each open question with its recommendation.

Fails when: nobody answers terminal questions. The session then asks nothing in the terminal. It puts the open questions where [Where questions go](questions.md#where-questions-go) sends them, takes and flags the safer, reversible reading of each, and goes on with the work that does not depend on an open answer.

## Docs pass

READMEs, docs sites, changelogs, skill texts and product copy: several documents checked against the code. Its text: [docs.md](../plugins/cedarloom/skills/workflow/references/docs.md).

1. **Inventory**: the session lists each document, its generator when it has one, and the facts it states. It also lists each topic of those documents with its quick and its in-depth document, or "none". For a generated document, the session edits its source, then regenerates it.
2. **Analysts**: the configured reviewers, run as in the [review loop](review-loop.md#reviewers), read the documents separately; a Claude analyst is a general subagent on its model and effort. Each gets the documents with the code they describe, the repository's `AGENTS.md` and its writing rules. With one reviewer, two instances of it run. They return findings in one format (id, document and line, kind, current text, evidence, proposed change) and edit nothing.
   - A finding is a statement the code, config or an official source contradicts, a missing current feature, or a stale name or version.
   - Copy that misses its reader is a finding too, as is text that records who decided, when, or a tracker reference.
   - Levels: a listed topic that lacks its quick or its in-depth document, or both, is a finding. So are two levels that state a fact differently.
   - Where the project keeps an agent table to link, agent-specific text in a page meant for every agent is a finding. Such text is a command prefix, a tool name or an agent claim.
   - The quick level explains the concepts first, one screen per concept, and links to the in-depth level. The in-depth level states every rule, setting, default, limit and failure case, and links back.
   - With copy or marketing skills installed, each analyst gets their paths for the copy findings.
3. **Decide**: the session alone checks each finding at its cited file, line or URL, takes or rejects it with a one-line reason, and makes every edit. It writes a missing level only when the pass's scope includes that topic; otherwise its finding stays open.
4. **Check**: the repository's docs build, text checks and generated-file checks. The report lists the findings taken, rejected and left open, per analyst.

Fails when: an analyst cannot run (its tool is missing, logged out or out of quota, or exits non-zero). The pass stops and asks, naming it.

Limits: the pass commits, and opens a pull request when the project uses them. The review of the standard flow runs only when the pass touches code, including what the repository's `AGENTS.md` counts as code.

Example: a pass over the README and the settings page finds a default the config loader changed. The analyst cites the loader's line, and the session takes the finding and fixes both documents.

## Research

Research is for outside dependencies and hard exploration. A question the code answers needs none: the session reads the code. Its text lives in the `research` skill of [`@cedarloom/skills`](../plugins/cedarloom-skills).

- Research makes no branch and no repository edit. Notes go to a scratch folder outside the repository, unless the user asks for them in it.
- A result a later task builds on goes into the repository as a named note file that names the feature it serves. The implementation task reads it, and its issue or pull request names it. The pull request that finishes the feature deletes the note.
- Two or more independent items run as one research subagent per item, in parallel, on the `light` role. Each researches directly, with no further subagents. The session merges one answer.
- Research on an item stops once the evidence that settles it is in. What stays open goes into the answer.
- Before a critical change builds on the answer, a fresh verify subagent checks each claim against its cited source and its confidence. An answer that records such a check of its current text skips it.
- A debated topic names what is disputed.
- Benchmarks name who ran them (independent or vendor), version, harness, model and effort, task count and runs per arm. Each delta stands next to its spread, and advertised claims next to measured ones.
- A question that needs running code gets a throwaway spike. It answers one question, written down before its first line, and stops once that question is answered. It lives in its item's scratch subfolder, in a copy of the repository when it needs the project's code, and it never merges. Its answer and evidence (the command and its output) go into the notes, and the change itself starts fresh with the tests and error handling the spike skipped.
- A research subagent's brief holds the question, the decision it feeds, the evidence that settles it, what is known and the sources to trust. It also names the subagent's scratch subfolder (after the item) and sets the return format (answer, source URL per claim, confidence) and the scope limit.

Example: "which of two queue libraries supports retries with backoff" runs one research subagent per library. The session merges one answer with a source URL and a confidence per claim.

## Diagnose

A bug whose cause is unknown runs these steps before its flow. Its text: [diagnose.md](../plugins/cedarloom/skills/workflow/references/diagnose.md).

1. **Reproduce**: before any change, one command that shows the symptom and fails, fast enough to rerun after every step. When no such command can exist (missing data, an account, hardware), the session names the blocker and asks. Where nobody answers, the question goes to the task's issue with what the session tried, and the task waits.
2. **Narrow**: the session reads the code path the command runs. When the command passed at an earlier commit, `git bisect run` finds the commit that broke it, and `git bisect reset` follows, also when the step ends early. Temporary debug output comes only where neither settles it.
3. **Name the cause** in one sentence, with file and line, that explains every observation. A change that hides the symptom without an explained cause is no fix. Without such a cause, the session reports the hypotheses ruled out and the evidence still needed, proposes no fix, cleans up and stops.
4. **Fix** the cause and rerun the command: it passes.
5. **Regression test** where the project's test rules call for one, usually the command as a test, seen failing on the old code.
6. **Clean up**: the diff holds the fix and its test, and no debug line or temporary file.

The report names the reproduction command and its output, the cause, and where the regression test is or why there is none.

A critical bug also gets these steps:

- The session shrinks the reproduction until each remaining input and step is needed for the failure.
- Before the first code change, it ranks three or more hypotheses, each with a prediction, and tests them in that order.
- A performance bug gets a baseline run before the fix and a run after it, on the same machine.

Production access, production data or instrumentation in a production system needs the user's explicit yes first. A safe default never stands in for it: where nobody answers, the question goes to the task's issue, else the report, and that step waits.

Example: a test that fails since last week gets `git bisect run node --test test/parse.test.mjs`, which names the commit. The cause is an off-by-one at the cited line, and the fix keeps the test as its regression test.

## Subagents and texts

| Subagent | Role | Does |
|---|---|---|
| review | `review` | one review of the diff before the pull request |
| recheck | the verifier; `light` in a watcher follow-up | a re-review of a fix range against the earlier findings: in the critical flow, and a watcher follow-up's own commits ([Follow-ups](watcher/follow-ups.md#follow-ups)) |
| verify | the verifier | a research answer a critical change builds on |
| research | `light` | one research item when items run in parallel |

- Each subagent runs on its role's model and effort from the model roles line, which `config.mts --roles` prints ([Model map](plugins/index.md#model-map)). An agent without the plugin's agents briefs a general subagent with the agent's lines ([Agents](plugins/index.md#agents)).
- Each subagent starts fresh: it sees its brief and the code, not the session's history.
- Scratch files (fields, bodies, commit messages, notes, logs) go in a task-named subfolder of the session's scratch folder, never at its top level. Agents of one session share that folder, so each subagent's brief names its own subfolder, and one agent's pull request body never replaces another's.
- The session writes GitHub texts as field values, and one script fills and checks them ([GitHub texts](plugins/github.md#github-texts)). A template wins: for a pull request, the script's `pr` mode finds the repository's own, else the owner's default in `<owner>/.github`, fills its sections from the fields and checks the body in one call, given the issue's body. For a work issue, the `template` mode writes the template, and the session fills its sections and checks the text with the `check` mode. A pull request of a task with an issue always holds `Closes <owner/repo>#<n>` and marks each Done when item of the issue met, not met or not checked, with evidence or the reason, and the watcher merges none with a row not met or not checked ([Rows not met](watcher/follow-ups.md#rows-not-met)); the script refuses a row count other than the issue's.
- On a GitHub 403 or 429 the session stops the call and reports its status and `Retry-After` value. It never retries in a loop, and retries once at most, and only after the wait the answer names: agent volume is the likeliest cause of an account suspension, and a retry loop adds to a secondary rate limit. The watcher pauses its own calls ([Limits](watcher/config.md#limits)).
- Questions go where the brief or the project sends them, else to you while you answer, else into one issue per question with the decision label, which the question queue lists, or the report ([Where questions go](questions.md#where-questions-go)).
- The report says done only on passed checks ([Working rules](working-rules.md)).

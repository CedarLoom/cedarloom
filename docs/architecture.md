# Architecture

This page shows how the parts of CedarLoom fit together: what each part is, how an issue becomes a merged pull request, where state lives and which text and actions each part trusts. Read it before you change a part, then the reference page it links for the details.

## Parts

CedarLoom is one plugin, [plugins/cedarloom](../plugins/cedarloom), with the skills plugin [plugins/cedarloom-skills](../plugins/cedarloom-skills) it depends on, and one command, [`cedarloom`](../cli/README.md). Nothing else needs to run: no server, no app, no database. Two optional views read the `cedarloom` command's output: the [CedarLoom app](../app/README.md) in `app/`, which releases with the plugin and the command at one version, and the [Orca panel](https://github.com/CedarLoom/orca-cedarloom) in its own repository.

```mermaid
flowchart LR
  you(["You"])
  subgraph machine["Your machine"]
    cli["cedarloom CLI"]
    subgraph plugin["cedarloom plugin"]
      watcher["Watcher"]
      providers["Session providers"]
      hooks["Hooks, skills, agents, instructions"]
    end
    tools["Session tools: plain, terminal, or the Orca app"]
    agent["Agent session: Claude Code, Codex, Antigravity, OpenCode or Copilot CLI"]
  end
  github[("GitHub: issues, pull requests, checks")]
  subgraph views["Optional views"]
    app["CedarLoom app, in this repository"]
    panel["Orca panel, in its own repository"]
  end
  app -- "reads its JSON output" --> cli
  panel -- "reads its JSON output" --> cli
  panel -- "reads questions and checks" --> github
  you -- "commands" --> cli
  you -- "interactive sessions" --> agent
  you -- "ready labels, answers, releases" --> github
  cli -- "starts and steers, edits the user config" --> watcher
  watcher -- "start, status, stop, cleanup" --> providers
  providers --> tools
  tools -- "runs each worker in" --> agent
  agent -. "loads" .-> hooks
  watcher -- "polls, follows up, merges" --> github
  agent -- "pushes, opens pull requests" --> github
```

| Part | Where | What it does | Runs when |
|---|---|---|---|
| Hosts | [packages/hosts](../packages/hosts) | What CedarLoom knows of each host: its program, model and effort rules, hooks, agent files, install commands and state folder ([Packages](development.md#packages)). | Loaded by the agent providers, and by the scripts that write the host files and the bundles. |
| Shared | [packages/shared](../packages/shared) | What every part uses: git, locks, the state folder, child processes, the start order, usage metrics, log files, texts and skills. | Loaded by every other part. |
| Contracts | [packages/contracts](../packages/contracts) | The contract of each provider kind, the extension manifest, the trigger events and the owner-only path list. | Loaded by the packages above it. |
| Config | [packages/config](../packages/config) | The config loader and schema, the flow templates' schema, the model pick, and the merge, trust and grade rules that hooks, providers and the watcher share. Owner-only: a change merges only by the owner. | Loaded by the packages above it, and run by the session-start hook. |
| Flow | [packages/flow](../packages/flow) | The run journal and the steps of a flow run. Owner-only. | Loaded by the watcher and the monitor. |
| Guard | [packages/guard](../packages/guard) | Judges a tool call for the guard hook. Owner-only. | The hook `hooks/guard/guard.mts` loads it before a tool call, and the config loader tries an own rule's examples with it. |
| Forges | `packages/tracker-<forge>` | The repository and issue providers of GitLab, Gitea and Forgejo, Azure DevOps, Jira and Linear, each with what the guard reads of its CLI and API. GitHub's are in [packages/providers](../packages/providers). | Loaded by the provider registry and the guard. |
| Hooks | [hooks](../plugins/cedarloom/hooks) | Add the working rules at session start; refuse the question tool while away; refuse owner-only `gh` calls and an agent's unmarked comment (the guard); add the mishap line. | The agent runs them at session start, subagent start and before a tool call. Each checks its feature in `cedarloom.json` first. |
| Skills | [skills](../plugins/cedarloom/skills) | Instructions for one kind of work. `workflow` sets the risk class and the flow; `setup`, `away` and `assistant` serve you. | A user or a brief starts them. |
| Skills plugin | [plugins/cedarloom-skills](../plugins/cedarloom-skills) | The skills that also run without the `cedarloom` plugin, such as `research`, `spec`, `kaizen`, `audit` and `maintain`, and the mishap log's hook. | A user or a brief starts a skill; the agent runs the hook. |
| Agents | [instructions/agents](../plugins/cedarloom/instructions/agents) | The workflow's subagents: `review`, `recheck`, `verify` and `research`, each with its model role and tools. | The workflow skill starts them; a watcher follow-up worker starts `recheck` on its own commits. |
| Instructions | [instructions](../plugins/cedarloom/instructions) | `global.md` holds the working rules the rules hook adds; `worker.md` holds the rules that end the brief of every flow run step's worker, `worker-files.md` the formats of the files it writes. | Read through a hook or a brief. |
| Session providers | [packages/providers/src/session](../packages/providers/src/session), [packages/session-orca](../packages/session-orca) | One command per provider with `start`, `status`, `stop`, `continue` and `cleanup`. The plain provider runs headless workers in git worktrees; the terminal and Orca providers run them elsewhere. | The watcher calls them. |
| Watcher | [packages/watcher](../packages/watcher) | A Node process under a supervisor. It polls GitHub every 3 minutes, follows up and merges pull requests, starts flow runs for ready issues, alerts and a red default branch, and scheduled audits. | From `cedarloom start` to `cedarloom stop`. It runs no model itself. |
| Extensions | [packages/extensions](../packages/extensions) | User-scope extension store and `cedarloom-extension.json` manifest validation for `cedarloom ext`. | When you run `cedarloom ext`. |
| Own extensions | `extensions/<id>` | CedarLoom's own app extensions, [cswap](extensions/cswap.md) and [ponytail](extensions/ponytail.md). Each uses the extension contract alone, as one from another repository does. | As child processes of `cedarloom ext run`, the app and the watcher. |
| Monitor | [packages/monitor](../packages/monitor) | What runs cost and how they went: the usage scan, scores, health, kaizen and the mishap log ([monitor](monitor.md)). | The watcher and the `cedarloom` command run it. |
| Bench | [packages/bench](../packages/bench) | Replays merged tasks to compare models, plugins and versions ([bench](plugins/bench.md#bench)). | `cedarloom bench`, with `features.bench` on. |
| CLI | [cli](../cli) | Starts and steers the watcher and edits the user config. It runs the installed plugin's scripts as child processes, and imports no file of `plugins/`. | You run it in a terminal. |

A package imports only from packages below it, in this order: `shared`, `hosts`, `contracts`, `config`, then `providers` with the `tracker-*` packages and `session-orca`, `guard`, `extensions`, `flow`, `watcher`, `monitor` and `bench`. One import goes up: the config loader's of `@cedarloom/guard/own-rules`, as the examples of an own guard rule are read as the guard reads a call. The plugin's hooks and skills lie above them all, and no package imports a file of `plugins/`. One package imports another's module as `@cedarloom/<package>/<module>`, which that package's `exports` names, and its own modules by relative path. Of `providers`, the watcher imports only the registries and a kind's command (`run.mts`, for the trackers `issue.mts`) ([0009](decisions/0009-providers-by-capability.md)). Oxlint checks each `import`, `export ... from` and `import()` with a quoted path against this order and refuses an import cycle (`oxlint.config.mts`, run by `check.mjs`); it does not see a path built at run time or passed to `new URL()`, by which one package starts another's script.

`hooks/claude-code.json` and `instructions/agents/` are the source of the host files: `agent-files.mjs` writes each host's hooks and agents from them ([Agents](plugins/index.md#agents)). Every agent runs the same hook scripts.

Decisions behind this shape, each with the options it rejects: [0001 A plugin and a CLI only](decisions/0001-plugin-and-cli-only.md), [0002 An agent-neutral core with runtime adapters](decisions/0002-agent-neutral-core.md), [0003 TypeScript without a build](decisions/0003-typescript-without-a-build.md), [0009 Providers by capability](decisions/0009-providers-by-capability.md), [0011 Extensions](decisions/0011-extensions.md), [0014 GitHub App tokens for sandboxed workers](decisions/0014-github-app-tokens.md), [0015 App extension slots](decisions/0015-app-extension-slots.md), [0016 Guided setup](decisions/0016-guided-setup.md), [0017 The app in this repository](decisions/0017-app-in-this-repository.md), [0018 Declarative flow triggers](decisions/0018-declarative-flow-triggers.md), [0019 The flow editor canvas](decisions/0019-flow-editor-canvas.md), [0020 Trigger event catalog](decisions/0020-trigger-event-catalog.md), [0021 One attention state for every entry that asks for the owner](decisions/0021-attention-states.md), [0022 One built plugin per host](decisions/0022-one-built-plugin-per-host.md).

Reference pages: [The plugin](plugins/index.md), [Skills](skills.md), [Risk classes and flows](workflow.md), [The review loop](review-loop.md), [Session providers](providers/session.md), [The watcher](watcher/index.md).

## From issue to merge

The path of an issue that the watcher builds on its own runs in four steps: Plan (steps 1 to 4 below), Build (5), Verify (the review, fixes and gate of 5 and 6) and Ship (6 to 10). Release and deploy stay outside CedarLoom, in the project's CI/CD.

```mermaid
flowchart LR
  subgraph cedarloom["CedarLoom"]
    plan["Plan: you mark the issue ready, the watcher picks it"]
    build["Build: a worker in its own worktree"]
    verify["Verify: review agents and the project's checks"]
    ship["Ship: the pull request, follow-ups and merge"]
  end
  cicd["Release and deploy: the project's CI/CD"]
  plan --> build --> verify
  verify -- "findings: fix, then re-review" --> build
  verify -- "clean" --> ship
  ship -- "merged" --> cicd
```

The watcher's start decision for one ready issue, at its turn in the [start order](watcher/start-order.md#start-order):

```mermaid
flowchart TD
  order["Start order: fixes and follow-ups, then the queue's first entry, then the queue and labelled issues by turns: repositories with nothing in hand, repository priority, cl:p label, age"]
  ready{"Marked ready by a writer, and the body passes the ready check?"}
  blocked{"Does an open issue block it?"}
  room{"Room under the worker cap and the host, owner and repository limits?"}
  start["A flow run starts; the issue gets cl:session"]
  order --> ready
  ready -- "no" --> skipped["Skipped and logged; a failed ready check gets a comment"]
  ready -- "yes" --> blocked
  blocked -- "yes" --> waitBlocked["Waits until its blockers close"]
  blocked -- "no" --> room
  room -- "no" --> held["Held, read again on the next poll"]
  room -- "yes" --> start
```

Each step names the part that takes it.

1. **Ready.** You label an issue `cl:ready-for-agent` in a repository where the default trigger `implement`, on unless you switch it off, is on ([`flow.triggers`](watcher/config.md#flowtriggers)). The watcher picks it when the labeler has write access, its body passes the ready check where its flow asks for one, no open issue blocks it, and each item of its Starts after line has passed or merged ([Ready issues](watcher/start-order.md#ready-issues)).
2. **Order and room.** The watcher puts every start of the poll in one [start order](watcher/start-order.md#start-order): red default branch fixes, alert fixes and follow-ups go before ready issues. Each start needs room under the [worker cap](watcher/start-order.md#worker-cap) and the [limits per scope](watcher/start-order.md#limits-per-scope).
3. **Brief.** The watcher reads the issue's trusted text and writes each step's brief in code (`packages/watcher/src/runs/briefs.mts`), which ends with the [worker rules](../plugins/cedarloom/instructions/worker.md). An issue whose text is not trusted ([Trusted text](watcher/follow-ups.md#trusted-text)) starts nothing.
4. **Worker.** The watcher starts one flow run per issue and claims the issue with `cl:session`. Each skill or instruction step of the run starts its worker with the session provider's `start`. The provider creates a worktree on a new branch and runs the agent's CLI with the prompt to read `.cedarloom/brief.md`.
5. **Build and review.** The worker follows the [workflow skill](workflow.md): it writes the risk line and builds. Under a flow that reviews (`builtin/implement-review`; the default, `builtin/implement`, does not), fresh `review` agents check the diff, and the worker fixes their findings in the rounds its risk class allows (`flow.gates` of the config): by default one for low, medium and high work, rechecked when it fixed a Blocking finding, and two for critical work, each rechecked. A critical change builds against an acceptance table, the issue's Done when or a spec, whose rows the review marks met or not met.
6. **Pull request.** The worker runs the project's changed-files check, pushes and opens a pull request that closes the issue. Then it writes `.cedarloom/result.json` and ends: the watcher's follow-ups own red CI and review threads.
7. **Track.** The watcher reads each worker's `status` on each poll and posts a worker's question on its pull request with `cl:needs-human`, and a default the worker took in place of a question without it ([Defaults taken](watcher/follow-ups.md#defaults-taken)). A worker that ends without a pull request gives its issue to the owner with a comment that says why; where `autonomy.level` allows, a run that failed outside its work gets one retry first, and at `"full"` the issue stays open without the owner ([Autonomy](watcher/config.md#autonomy)).
8. **Follow up.** Each poll, the watcher checks the pull request. A failed check, a conflict, a branch rule its commits break, a trusted change request or a review bot's thread starts a one-shot follow-up worker, again for each new one until the pull request merges. A safety stop against fix loops hands it to the owner with `cl:needs-human` and a comment that says why ([Follow-ups](watcher/follow-ups.md#follow-ups)). With `merge` on, a green high or critical head without valid verdicts gets a [review follow-up](watcher/follow-ups.md#follow-ups) only where its flow reviews: that of its flow runs, or for a pull request no flow run built the flow of the trigger [`pull-requests`](watcher/follow-ups.md#the-trigger-pull-requests), which by default only fixes. While that trigger is off, no follow-up worker starts.
9. **Merge.** Where `merge` is on, the watcher squash-merges once every check is green (or the head has none), GitHub reports the merge state `CLEAN`, the default branch is not red, a high or critical pull request of the watcher whose flow reviews has review verdicts valid for its head, and the head is green 3 minutes or more after the watcher first saw it. It merges by itself only up to the risk your level lets it, at the default level nothing; any other merge [waits for you](watcher/follow-ups.md#merges-that-wait). It refuses a change to a [sensitive path](watcher/follow-ups.md#sensitive-paths) or a weakened test with `cl:needs-human`; you merge those.
10. **Clean up.** Once the pull request is merged or closed, the watcher removes the worker's worktree, job folder and containers through the provider's `cleanup`.

Another entry joins this path at a later step: an interactive session runs the workflow skill itself from step 5, and the watcher takes its pull request once it is open.

Decisions on how work flows, each with the options it rejects: [0004 GitHub is the work queue, and one worker builds each ready issue](decisions/0004-github-work-queue-one-worker-per-issue.md), [0005 Owner-only paths](decisions/0005-owner-only-paths.md), [0006 One reviewer by default, picked by usage room](decisions/0006-one-reviewer-picked-by-usage-room.md), [0007 Specs checked once when written](decisions/0007-specs-checked-once-when-written.md), [0010 Flow as code](decisions/0010-flow-as-code.md), [0012 Parallel work, conflicts repaired](decisions/0012-parallel-work-conflicts-repaired.md), [0013 Flow templates and the run journal](decisions/0013-flow-templates-and-run-journal.md).

## Measure and improve

Each layer of the harness must earn its tokens. The watcher's [task records](monitor.md#task-records) measure each job; [task scores](monitor.md#task-scores) and, with `features.judge` on, [rubric scores](monitor.md#rubric-scores) grade them; `/kaizen` reads both and proposes three changes at most, with `features.kaizen` on as one [plan issue](plugins/questions.md#plan-issues) for you ([Improvements](monitor.md#improvements)); the [bench](plugins/bench.md#bench) runs merged tasks with and without a change.

```mermaid
flowchart LR
  measure["Measure: each job's tokens and outcome in tasks.jsonl"]
  score["Score: task scores, and rubric scores with judge on"]
  kaizen["Kaizen: /kaizen proposes three changes at most"]
  bench{"Bench: as many tasks solved at no more tokens per solved task?"}
  measure --> score --> kaizen --> bench
  bench -- "yes: you merge it" --> measure
  bench -- "no" --> dropped["Dropped"]
```

The decision on what a harness layer must prove to stay, with the options it rejects: [0008 Measure, route and improve](decisions/0008-measure-route-improve.md).

## State

CedarLoom keeps its state in files and on GitHub, never in a running process alone. A restarted watcher reads both and goes on.

| State | Where | Written by |
|---|---|---|
| User config | `$XDG_CONFIG_HOME/cedarloom/cedarloom.json`, with an `owners["<login>"]` section per owner and a `repos["<owner/repo>"]` section per repository | you, `setup` and `cedarloom config` |
| Project config | `cedarloom.json` in the repository root, in git; it can only tighten the user config ([Features](plugins/index.md#features), [Config](watcher/config.md#keys)) | the repository's maintainers |
| Watcher state | `$XDG_STATE_HOME/cedarloom/watcher/`: `jobs.json` (its workers), `alerts.json`, `queue.json`, `outside-closed.json`, `attention.json`, `overrides.json`, `branch-rules.json` (each branch's rules per login, read again after a day and kept 30 days, with those a refused merge or push named), `order.json`, `limits.json`, `kaizen-auto.json`, `tasks.jsonl`, `choices.jsonl`, `watcher.json` and `watcher.log` | the watcher |
| Watcher clones | `$XDG_DATA_HOME/cedarloom/clones/<owner>/<repo>` | the watcher |
| Provider jobs | one folder per job, for the plain provider `$XDG_STATE_HOME/cedarloom/session/plain/<job>/`: `job.json`, the brief and the agent's output | the provider |
| Worker files | `.cedarloom/brief.md`, `.cedarloom/result.json` and `.cedarloom/meter` in the worker's worktree, excluded from git ([Result file](providers/session.md#result-file)) | the provider, the worker and, for the meter, the watcher |
| Away state | `away/all.json` in the CedarLoom state folder and one file per Claude Code process in the plugin's data folder ([Terminal questions](plugins/questions.md#terminal-questions)) | the away hook |
| Questions | issues labeled `cl:needs-decision`, and workers' questions on pull requests and issues labeled `cl:needs-human` ([Questions and away](questions.md)) | the watcher, and sessions while you are away |
| Mishap log | `mishaps/` in the state folder (`$XDG_STATE_HOME/cedarloom`, or an absolute `$CEDARLOOM_STATE_DIR`), or `monitor.folder` ([Mishap log](plugins/rules.md#mishap-log)) | sessions with `monitor.mishaps` on (the default), and the watcher's daily detectors, both through the `kaizen` skill's `mishap.mts` |
| Extensions store | `$XDG_STATE_HOME/cedarloom/extensions/`: `extensions.json`, `extensions.lock` and one pinned checkout folder per extension id ([0011](decisions/0011-extensions.md)) | `cedarloom ext` |
| App answers | `$XDG_STATE_HOME/cedarloom/app-answers/`: the last answer of each slow read the app shows, at most 50 files of up to 4 MiB, readable by you alone (on Windows the app does not restrict them: they have the access rights of the state folder), with text shaped like a secret redacted; the app shows one after a start only at the same user config, with its age, and reads it anew behind it | the app |
| Pull request state | GitHub: the labels `cl:session`, `cl:needs-human`, `cl:ready-for-agent` and `cl:p<n>`, and the watcher's `CedarLoom follow-up` comments, which it counts | the watcher, the workers and you |

`~/.config`, `~/.local/state` and `~/.local/share` stand in where an `XDG_` variable is unset or not absolute. An absolute `CEDARLOOM_STATE_DIR` is the state folder itself, in place of `$XDG_STATE_HOME/cedarloom`, for the plugin, the CLI, the app and the watcher alike.

The config loader resolves each key over four scopes, each over the one before ([Config](watcher/config.md#keys), [Features](plugins/index.md#features)):

```mermaid
flowchart LR
  defaults["Defaults: the plugin's models.json and each key's default"]
  user["User config: this machine, the only home of user-only keys"]
  local["Local config: the user config's section for one repository"]
  project["Project config: cedarloom.json in the repository, shared"]
  resolved["The resolved config"]
  defaults --> user --> local --> project --> resolved
  project -- "a user-only key or a wrong value" --> refused["Refused whole"]
```

The lists `trustedAuthors`, `reviewBots.logins` (in place of its default), `sensitivePaths`, `generated` and the `allow` and `block` lists of `ownerPaths` add up over the layers, and `dispatchWorkflows` over the user and local config. `merge`, `alerts.enabled`, `resumeOnReply` and `stacks` are off once any layer switches them off, and `merge` is on only where the user, owner or local config turns it on. The switch and the flow of each flow trigger come from the most specific of the user, owner and local configs that sets them, and a project config only switches one off. A project config's model role keeps the earlier layers' candidates on each agent it does not name ([Model map](plugins/index.md#model-map)). Every other key comes from the last layer that sets it. A project config cannot switch a feature off, turn `merge` on, raise a limit or the repository priority, or switch on a trigger. An unknown key there is ignored and logged.

## Trust boundaries

Under one gh login, you, the watcher and every worker post as the same account. Trust therefore rests on who wrote a text and on checks in code, not on who posted it.

- **Text.** Issue and pull request text counts only from the repository owner, a collaborator with write access or a login in `trustedAuthors`, and on a pull request a review bot in `reviewBots.logins`. Other text never reaches a brief ([Untrusted input](plugins/github.md#untrusted-input), [Trusted text](watcher/follow-ups.md#trusted-text)). Text with the line `<!-- cedarloom: agent -->` is an agent's and never counts as an instruction or a reply. What the watcher posts and files embeds no image from an outside host, as an image's URL is fetched each time the page is viewed ([Agent text images](plugins/github.md#agent-text-images)). In that text, and in the title of a pull request it opens, a token, a key block, a bearer value or a password in a URL of a recognizable shape reads `[redacted]`; a secret of no such shape stays.
- **Config.** A project config (`cedarloom.json`) can turn a feature on, add sensitive paths and lower limits. It cannot turn a feature off, turn `merge` on or raise a limit, so a cloned repository cannot weaken what you set on this machine.
- **Pull requests.** The watcher follows up and merges only pull requests by its own login, a `trustedAuthors` login or a code owner, and never one from a fork.
- **Merge.** CI, GitHub's merge state, the sensitive paths and the test check gate a merge; a review comment is advisory. The watcher merges only where the user config turns `merge` on, and never a change to its own merge code, the CI workflows or what runs commands on your machine ([Sensitive paths](watcher/follow-ups.md#sensitive-paths)).
- **Sessions.** The guard refuses merges, releases, admin operations and token commands in every session and subagent ([guard](plugins/github.md#guard)). It stops a session that forgets, not one that works around it, so protect the default branch with a ruleset as well.
- **Workers.** A worker runs unattended in the user config's `workerPermissionMode`, with your agent sign-in, git credentials and `gh` login ([Command](providers/session.md#command)). Run unattended work only on a machine or container you can restore, with tokens scoped to the repositories it needs.
- **Releases.** No session and no watcher publishes a release: releases stay yours ([Releasing](releasing.md)).

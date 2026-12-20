# 0013: Flow templates and the run journal

Supersedes the fixed-spine and no-named-flows exclusions of [0010](0010-flow-as-code.md). Preserves all 0010 safety floors, `flow.gates` (CedarLoom/cedarloom#1688), and `flow.points` (CedarLoom/cedarloom#1558).

## Context

[0010](0010-flow-as-code.md) placed `flow.gates`, `flow.followUps`, and eight add-only `flow.points` on a single fixed spine. Two limits now appear:

1. Distinct tasks (critical spec-gated work, read-only triage, parallel documentation audits, defect diagnosis, default-branch bisection) already follow different step shapes, need reusable flow templates selected by risk class, repository, changed paths, and normalized labels across all issue providers, and need per-step `skill` overrides aligned with `@cedarloom/skills` (CedarLoom/cedarloom#1696).
2. Per-run state is scattered across `jobs.json`, `taken.json`, `tasks.jsonl`, `owner.json`, `notes.json`, and `.cedarloom/result.json`. Adding flow steps, owner gates, head-bound verdicts, artifacts, generation-fenced claims, and local proposals as separate ad-hoc files creates split ownership and stale reads.

## Decision

Wave 1 establishes two primitives in `plugins/cedarloom/core/`, landing after CedarLoom/cedarloom#1549 and shipping alongside CedarLoom/cedarloom#1558 and CedarLoom/cedarloom#1599 as one breaking release, with zero behavior change for existing repositories.

- **One run journal.** Each run appends schema-checked events to `$XDG_STATE_HOME/cedarloom/watcher/runs/<runId>/journal.jsonl` under a per-run lockfile (`journal.jsonl.lock`) with monotonic `seq` numbers and one pure reducer (`reduceRun()`). It owns `run.started`, `step.started`, `step.ended`, `claim.acquired`, `claim.taken`, `claim.released` (monotonic `generation`, replacing `taken.json`), `artifact.recorded` (immutable `O_NOFOLLOW` regular-file copies), `verdict.recorded` (bound to `treeSha`, `baseSha`, `ruleHash`), `gate.opened`, `gate.resolved` (authenticated owner only, bound to `headSha`), `question.asked`, `question.answered`, `proposal.created`, `proposal.filed`, `proposal.dismissed`, `proposal.undismissed`, `proposal.linked`, `score.recorded`, `run.escalated`, `pr.pushed` (a flow run's pull request and the head it pushed there), and `run.ended`. A step event names the step's place where it ran in a parallel branch or as a fanOut target (`branchPath`, `target`). `core/journal.mts` is the sole writer folding cross-run indexes (`tasks.jsonl`, `scores.jsonl`, `proposals.jsonl`) so history and dismissed proposal fingerprints survive run-directory cleanup.
- **Canonical JSON flow templates.** Templates live in `*.flow.json` (zero runtime YAML dependencies, [0003](0003-typescript-without-a-build.md)). `plugins/cedarloom/core/flow.mts` owns schema checks, tighten-only verification, atomic `planHash` compare-and-write, and step transitions. Every `kind: "script"` resolves through a static allowlist; every step declares `writeAccess: "read-only" | "workspace"` enforced in code; a step's kind says what it runs: a `script` step its static script, a `skill` step the `skill` it names (with an optional `text`), an `instruction` step its `text`, or the markdown `file` it names in its own layer's `flows/instructions` folder (relative, no `..`, no link, at most 64 KiB, read once at the run's start), alone, and a `fanOut` or `merge` step its `skill` (default `"workflow"`) and any `text`; an instruction step takes no review role, as a review records its verdict by its skill; a skill resolves in order: project `.cedarloom/skills/` (no symlinks), user config skills, installed `@cedarloom/skills`, core plugin skills, passed explicitly in the step brief across all supported agent hosts ([0002](0002-agent-neutral-core.md)).
- **Zero-behavior-change default template.** Today's delivery spine ships as `builtin/default`, parameterized by `flow.gates`, `flow.followUps`, and `flow.points`.
- **Preserved 0010 floors.** Static post-write dominance verification proves no workspace write bypasses `review`, `recheck`, `securityReview` (at critical), or `gate`. At `recheck` `blocking`, only a fix round that fixed no Blocking finding (its `approved` outcome) may skip the recheck; at `always` that outcome leads to the recheck too. At routine without a security review, the `behavior-free` script's `approved` outcome stands in for the review on that path only, outside parallel branches, never as a recheck; a run follows the steps its risk class gives these outcomes. Selection runs in two phases: advisory intake metadata before start, then authoritative post-diff escalation (never downgrading). Project configs never weaken user floors, never run commands at watcher points, and never choose privileged host runners (per-step runner choice stays deferred until CedarLoom/cedarloom#1442).
- **Clear product boundaries.** Self-improvement, backlog, and maintain runs record local proposals only (no automated plan issues or draft PRs); only proposals the owner explicitly files become tracker issues. Decision records default to `"off"` until enabled per repository (`"repo"` or `"vault"` via `cvault` for `CedarLoom/vault` and `CedarLoom/wiki`) and run only on explicit decision steps such as `spec` and `critical`. The app (`app/`) embeds no web terminal and CedarLoom runs no local MCP server: human handoff uses journal-backed CLI `take` and `handback` plus a read-only SSE live log tail.

## Consequences

- One append-only event log per run backs live views, Inbox, factory map, gate receipts, take and hand back, proposals, scoring, and bench with one owner per value.
- Existing repositories keep identical behavior on `builtin/default` while gaining structured run journals in Wave 1.
- Clean-slate cutover removes `taken.json` and the old top-level keys for the gate's and the conflict follow-up's commands in the Wave 1 breaking release without fallback shims.
- Watcher startup scans only open run journals to rebuild active state; closed runs fold into `tasks.jsonl`, `scores.jsonl`, and `proposals.jsonl`.

## Rejected options

- **Keeping only the fixed spine with separate per-feature JSON files.** Fragments ownership across competing lockfiles and blocks multi-step templates and label-driven selection.
- **Using an embedded SQLite store in the plugin core.** Adds cross-process lock contention and experimental module warnings on Node 22 CI, and is harder to tail incrementally than append-only JSONL.
- **Filing automated plan issues or draft pull requests for kaizen and backlog runs.** Creates external tracker noise and lacks permanent local dismissal memory.
- **Embedding an interactive web terminal or a local MCP server.** Adds native binary dependencies and local attack surface to duplicate the developer's own terminal and the CLI.

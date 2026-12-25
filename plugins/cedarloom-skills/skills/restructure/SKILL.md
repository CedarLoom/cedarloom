---
name: restructure
description: "Restructures a codebase into layers: maps it, plans the target, files the issues and builds them as pull requests."
disable-model-invocation: true
argument-hint: "[map | plan | file | build] [<scope path>] [--plan <plan file>]"
metadata:
  writes: "Map and plan: the plan file, outside the repository. File: issues in the project's tracker after approval, and their numbers in the plan file. Build: one branch and pull request per issue."
---

# Restructuring a codebase

Turns a tangled tree into layers that import only downward. Every claim carries a file and line from this session's reads. A restructure moves code first and changes behavior separately, so each pull request reviews as a rename or as a change, never both.

When the session reports `CedarLoom: active` (or `CEDARLOOM_ACTIVE=1`, a CedarLoom SessionStart line, or `cedarloom` on `PATH`), also read [cedarloom.md](references/cedarloom.md).

## Settings

From $ARGUMENTS (Codex: the text after the skill name): the phase (`map`, `plan`, `file`, `build`; none means all four, stopping for approval after `plan`), an optional scope (a folder or package) and `--plan <file>`, the plan file (default: `restructure-plan-<origin owner>-<repository name>.md` in the system's temporary folder; name its path in every report). The plan file opens with the repository's origin URL and the commit it maps. `file` and `build` read the approved plan from it and stop when it is missing or names another repository. Run on a clean working tree at the default branch's newest commit; note `git rev-parse HEAD`.

## Map

1. Components: packages, top folders by the build and import graph, entry points (hooks, scripts run by path, binaries), public contracts (exports, CLI, config and file formats, plugin manifests), generated and vendored content (listed, left out).
2. Import graph between components with `dependency-cruiser`, installed and run as `<skill folder>/../maintain/references/tools.md` says (Claude Code: `<skill folder>` is `${CLAUDE_SKILL_DIR}`; a scratch folder outside the repository, its pinned version, a rules file with `no-circular`; without a rules file it reports no cycle). Without that file: its newest release at least 3 days old, the same way. Other stacks: the language's module listing. List every cycle with its path and the imports that make it (file and line).
3. Seams: files over a size limit (800 lines unless the project sets one), one fact kept in several places (lists, constants, enums), `if` chains on a vendor or kind name across modules, modules a higher layer imports only for a leaf helper.
4. Constraints: the project's instruction files, decision records and CI checks that pin the layout; open pull requests that touch the files (a move rebases them).
5. Known findings handed in: verify each on the current commit and give it a verdict (holds, changed, gone) with its evidence.

## Plan

Write the map and the plan to the plan file, opening with a summary to accept or reject:

- **Layers**, lowest first, each with what it may import. A lower layer never imports a higher one. A leaf helper moves down to the lowest layer that uses it.
- **Target** per file: the package or folder it moves to. One owner per fact: a registry for kinds and vendors replaces name comparisons.
- **Reuse:** each piece of own code a pinned, widely used package or the standard library already does, with its license. Never copy package code into the repository.
- **Decisions** the owner makes (a new build step, a changed install path, a public interface), each with a recommendation and confidence.

Stop for approval of the plan before filing.

## Layer check

The layers hold only while CI enforces them. The plan names the check; the first move's issue adds it, else the plan's first issue:

- A committed rules file, run in the project's check command and in CI, that fails the build on a violation: with `dependency-cruiser`, one `forbidden` rule per layer (`from` the layer's paths, `to` the paths of every higher layer, `severity: error`) and `no-circular`; other stacks: the equivalent (`import-linter` layers in Python, crate boundaries in Rust).
- A size check that fails on a source file over the limit, generated files left out.
- Run both on the default branch first. What they find there is the baseline (`dependency-cruiser`'s known-violations file, a list of files for the size check): the check fails only on a violation the baseline does not list, so the first move ships before the rest is fixed. A move carries its files' baseline entries to their new paths. Each issue removes the baseline entries it fixes; the last one leaves the baseline empty and deletes it. Prove each rule fails: a scratch commit with one forbidden import and one oversized file must fail the check, then is dropped.

## File

One issue per coherent change, in build order, with Goal, Why (file and line), Done when items with a check command each, risk class and size as step 4 of `<skill folder>/../refine/SKILL.md` defines them (without that file: S, M or L, L when the parts touch the same files or cannot ship alone). No tiny tickets. Fold into an existing open issue where one fits; link related ones instead of duplicating them. Each issue names the issues it waits for (the tracker's blocked-by link where it has one). Set each issue's risk label by `<skill folder>/../refine/references/trackers.md` (Risk label); without that file, its `**Risk:**` line stands alone. Write each issue's number into the plan file. Order:

1. The safety net: type checking and tests over every file the moves touch.
2. Leaf moves that break cycles, together with the layer check that proves them. Where moving a whole file keeps a cycle, the move extracts the leaf helper the other side imports into its own module, its body unchanged; a new package or build target the moves land in is scaffolded in the same issue, before the first move into it.
3. Merges of a concept split across folders, behind one contract.
4. Package or build changes beyond that scaffold.
5. Registries that replace scattered name checks.
6. File splits along seams.
7. Behavior changes and new capabilities last.

## Build

- One branch and pull request per issue. An issue starts after the issues it waits for have merged; two issues run in parallel only when neither waits for the other and their changes touch no common file, judged again when the second branch starts.
- A move is `git mv` plus import updates and nothing else, so review sees renames, or a leaf helper extracted to break a cycle (File, step 2) with its body unchanged; the layer check and a package scaffold may join it (File, step 2). A split keeps each function's body. Behavior changes and renamed public names go in their own pull request.
- Tests pass without changed expectations through every move; a test that must change shows a behavior change, which belongs in its own pull request.
- After the last edit, rebase onto the default branch, then run the project's full check and the layer check on the rebased branch, and report those results. A moved file conflicts with every open pull request that edits it: announce large moves and land them when few pull requests are open.

## Report

Per issue: its number, pull request, checks (passed, failed, not run) and what is left. Name the cycles and oversized files left, with counts before and after.

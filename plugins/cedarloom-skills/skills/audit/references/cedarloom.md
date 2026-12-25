# CedarLoom integration

Load this reference only when the session reports `CedarLoom: active` or `cedarloom` is on `PATH`. Standalone runs follow [SKILL.md](../SKILL.md) alone.

## Working rules duplication

When the CedarLoom plugin loads its `rules` feature for every session in the repository, treat a project instruction that repeats one of the injected working rules as a `duplicate` finding (action: `remove one; cite the working rule that stays`). Confirm that `rules` is active before proposing removal.

## Scorer rubrics

The generic linter at `scripts/lint.mjs` checks skills, agents, commands, hooks, links, imports, package scripts and dangerous commands. It does not validate CedarLoom scorer rubrics (`scorers/*/scorer.md` or `.cedarloom/scorers/*/scorer.md`). When auditing a repository with scorer rubrics under an active CedarLoom installation, run CedarLoom's own scorer linter in addition to `scripts/lint.mjs`.

## Runtime paths

`.cedarloom/` stores local runtime state created by CedarLoom. `scripts/token-budget.mjs` skips backticked `.cedarloom/` paths so they do not raise dead-path warnings.

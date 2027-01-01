# cedarloom lint

## `cedarloom lint [<path>] [--json]`

Runs the `audit` skill's `lint.mts` of `@cedarloom/skills` over the agent instruction files of the repository folder (the current folder by default), offline: the files of `include` in its `.github/token-budget.json`, else CLAUDE.md, AGENTS.md, `.claude/` rules, skills, agents and commands, plugin skills and agents and `docs/agents/`.

- Errors: an unknown or unreadable front matter key or value of a skill, agent or command, a plugin agent key Claude Code ignores or link outside `${CLAUDE_PLUGIN_ROOT}`, a dead link, anchor or `@import`, a CLAUDE.md beside an AGENTS.md it does not import, and a command in code that runs a script no `package.json` of the repository has (workspaces included; `run` of npm and pnpm, and `test`) or a package manager no lockfile or `packageManager` names, outside plugin folders, whose instructions run in other repositories, and outside lines that forbid it (never, do not, must not).
- It also reads the hooks of `.claude/settings.json` and `.claude/settings.local.json`, git-ignored too, and each plugin's `hooks/hooks.json` and manifest `hooks`: errors are a file that is no JSON, a hook event or tool matcher in another case, a matcher that is no regular expression and a `${CLAUDE_PROJECT_DIR}` or `${CLAUDE_PLUGIN_ROOT}` hook script or hooks file that does not exist; an unknown event or a matcher no built-in tool matches is a warning.
- Warnings: a skill name other than its folder or outside lowercase letters, digits and hyphens (the Agent Skills format, which Codex reads), a backticked path that does not exist, a CLAUDE.md or AGENTS.md over 2,000 tokens, a SKILL.md over 5,000 (a token counted as four bytes), and code that uses `--no-verify`, force-pushes (`--force-with-lease` passes) or pipes a download into a shell, unless its line forbids it (never, do not, must not).
- It prints one line per finding and exits 0 when clean or with warnings alone, 1 on an error and 2 on a usage error.
- `--json` prints `{ "files", "errors", "warnings", "findings" }`, each finding with its `level`, `rule`, `file`, `line` (null for the whole file) and `message`.

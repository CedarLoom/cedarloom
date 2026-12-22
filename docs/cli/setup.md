# cedarloom setup

## `cedarloom setup [<path>] [--yes] [--agents <list>] [--plan <file>]`, `cedarloom setup --apply <file>`

Sets up CedarLoom for this computer and the repository whose top folder is the path (the current folder by default), by the plugin's setup scripts, for the agents on PATH, or of those only the ones `--agents` names, comma-separated.

- Read only, it plans: the keys your user config lacks, which it never changes once set: `agents` and the model roles `skills/setup/scripts/agents.mts` proposes as balanced for those agents, shown with its strict proposal, which `config set` writes (`claude`, `codex`, `agy`, `opencode`), and, with `claude` among them, the repository's `watch` entry with the folder as its path where no entry names it and owner discovery misses it (no owner entry, or a fork); the CedarLoom labels the repository lacks (`skills/setup/scripts/labels.mts`); and as your steps, with `claude` among them, Claude Code's `outputStyle` and `statusLine` where its `settings.json` sets none.
- The plan names each host its `agents` name (`claude`, `codex`, `antigravity`), with its CLI on PATH, that has no install of the plugin at this command's version; applying installs it there, and only there, as `cedarloom update` does at this version (`cedarloom update` run with the version and those hosts handed on, which needs no npm).
- It prints the plan and asks one yes; `--yes` applies without asking, and without a terminal and without `--yes` it applies nothing and says so.
- `--plan <file>` also saves the plan, with its path and agents, in the file; `--apply <file>` makes a new plan for them and applies it without asking when it is the same as the saved one, else applies nothing and exits 1, so what changed since needs a new approval.
- It writes the user config as `config set` does, through the loader's check, with a `.bak` backup, and creates the labels through `labels.mts`; when the user config changed since the plan, it applies nothing and exits 1 (run it again for a new plan).
- Last, it prints the warnings of `skills/setup/scripts/warnings.mts` for the repository, which reads its newest release itself, and that a machine other people use needs a sandbox or a separate OS user.
- A config the loader refuses, a folder without `.git` or an origin that names no supported repository, no such agent on PATH or a failed provider read plans nothing and exits 1.

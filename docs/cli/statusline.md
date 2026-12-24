# cedarloom statusline

## `cedarloom statusline`

The first line of `status` from the counts `status` last wrote, with their age when older than 15 minutes, for [Claude Code's status line](https://code.claude.com/docs/en/statusline): it reads nothing from the repository host.

- Counts older than 5 minutes, or none yet, start one `cedarloom status --refresh` in the background; without counts yet it prints nothing.
- To switch it on, add `"statusLine": { "type": "command", "command": "cedarloom statusline" }` to `~/.claude/settings.json` (under `$CLAUDE_CONFIG_DIR` when set); to switch it off, remove that key.

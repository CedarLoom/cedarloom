# Driver install routes

Printed when no driver is present; the skill runs none of them. Look up each version first with `npm view <package> version` and print the routes with that exact version, never `latest`. When the lookup fails, print `<version>` as it stands and say it was not resolved.

| Driver | Package | Install |
|---|---|---|
| Playwright CLI, the default | `@playwright/cli` | `npm install -g @playwright/cli@<version>` |
| Playwright MCP in Claude Code | `@playwright/mcp` | `claude mcp add playwright npx @playwright/mcp@<version>` |
| Playwright MCP in Codex | `@playwright/mcp` | `codex mcp add playwright npx "@playwright/mcp@<version>"` |

Where `AGENTS.md` says tools run in a dev container, the CLI belongs in that container's definition, not on the host. After the install, run the skill again.

Claude in Chrome has no route here: it runs only on the `chrome` argument, and `/chrome` in Claude Code sets it up.

Sources: [Playwright CLI](https://github.com/microsoft/playwright-cli), [Playwright MCP](https://github.com/microsoft/playwright-mcp), [Claude Code with Chrome](https://code.claude.com/docs/en/chrome).

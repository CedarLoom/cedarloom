# The OpenCode host

Each item names what goes wrong in OpenCode's V2 plugin API (OpenCode 2) and the code that handles it: `plugins/cedarloom/hooks/opencode.mts` and the OpenCode part of `.github/scripts/agent-files.mjs`. Sources: [Server plugins](https://opencode.ai/docs/build/plugins/server), [Agents](https://opencode.ai/docs/agents), [Permissions](https://opencode.ai/docs/permissions), [Skills](https://opencode.ai/docs/skills).

## API version

- **V1 plugins do not run in V2**, and OpenCode 2 replaces the V1 binary. V1 has no API to register skills, never runs `permission.ask`, and `opencode run` offers no question tool there. The shim targets V2 only.
- **The entry** is a plain default export `{ id, setup }`; it needs no import of `@opencode/plugin`. `package.json` at the plugin root (written by `agent-files.mjs`) exports `hooks/opencode.mts`.

## Hooks

- **No session start event.** `ctx.session.hook("context")` runs before every agent-loop request, tool continuations included, and the text it adds is not stored in the session. The shim runs the start scripts once per session ID, the away switch's again once its state changed, and adds their text to each request. The title, generate and compaction requests have hooks of their own and get none.
- **Refusing a call:** a throw in `ctx.tool.hook("execute.before")` refuses the call, and the model gets the error message as the tool result. It runs before the permission rules, `--auto` included, so it is the guard's hook. A throw that is not a refusal refuses the call too: catch a failing script unless its Claude Code hook blocks on failure (`block` in `opencode/plugin.json`).
- **Code Mode and the API:** the shim also hooks `ctx.permission.hook("evaluate")` and gives the guard the request to the API, the command of an automation and the path of a file as the calls of the shell and the file tool. The hook has no way to fail, so the shim sets `effect` to `deny`, with the reason in `message`, for an error of its own too. The rule `opencode-api` keeps the list of reads that pass (`packages/guard/src/opencode-api.mts`): check it against the page `skill://opencode/api.md`, which OpenCode serves to a session, when the pinned version moves.
- **`permission.evaluate` does not run for `question`**, and a configured `deny` skips it: only `execute.before` refuses the question tool.
- **Plan mode** is the `plan` primary agent, which the user selects; no hook refuses it.
- **No hook event tells an unattended run apart**, so the question switch refuses only while away, as on Antigravity.
- **The shell tool** is `shell`, and its input's `command` is the whole command line.
- **Subagents:** the tool and context hooks run in a subagent's session too, so the guard refuses its calls.
- **MCP tools** are named `<server>_<tool>` with nothing that marks them, and `tool.execute.before` also runs for the calls Code Mode makes. The shim compares the name with the servers of `ctx.mcp.list()`; where it cannot read that list, any name with a `_` counts as an MCP tool.
- **Runtime:** plugin code runs inside OpenCode, not under Node.js, so the shim starts the hook scripts with the `node` of `PATH` (`program` in `packages/shared/src/git.mts`), and asynchronously: a synchronous spawn would stall every session of that process.

## Skills, agents and commands

- **A plugin's `skills/` and `agents/` folders are not discovered.** The shim registers each skill with `ctx.skill.transform`; a registered skill gets no front matter parsing, so the shim passes the body and sets `autoinvoke` from `disable-model-invocation`.
- **Skill IDs** carry the prefix `cedarloom-`: a skill found in a folder takes its ID from the path, so a bare `setup` can clash with another source. The user loads a skill as `@<skill-id>`.
- **Agent files** load from `~/.config/opencode/agents/` or a project's `.opencode/agents/`. A Claude Code agent file is skipped: `tools` must be an object, and `model` must be `provider/model#variant`. Without `mode: subagent` an agent loads as `primary`. `effort` and `omitClaudeMd` are ignored. Restrictions go in `permissions`, a list of `{ action, resource, effect }` where the last match wins. Every agent starts from allow on everything, MCP tools included, so a limit starts with a deny of `*`. OpenCode 2.7 fetches a page in Code Mode alone, whose tool is `execute`; it offers the tools of the agent's other actions there too. So `agent-files.mjs` allows it for the research agent, which may write and run commands anyway, and the read-only agents fetch no page.
- **A V2 command is code**, not a Markdown template: its `execute` submits a new prompt. The plugin registers none.

## Workers

The worker provider is `packages/hosts/src/agent/opencode.mts`. `node .github/scripts/live-agents.mjs opencode` runs it on a real OpenCode against a server on this machine that plays the model with fixed answers ([version and result](../plugins/index.md#what-a-real-run-has-shown)).

- **Proven there:** what the run shows of each agent, here in `auto` mode on an endpoint of your own; the start context in a subagent's requests.
- **Not proven:** that a real model builds a ticket, so the worker stays experimental; the other model providers and their limit errors.

- **The main interface takes no model**, so every worker runs `opencode run`, also in a terminal window, where you watch it but cannot answer it. Orca launches the main interface, so the `orca` session provider refuses an OpenCode worker.
- **A shared server:** `opencode run` joins the user's background server when one runs, whose tools keep the environment that server started with. A worker passes `--standalone`, which starts a private one for the run.
- **Version:** a worker needs OpenCode 2.3.0 (`openCode` in the plugin's `release.json`), as it passes `--archived`, which 2.2.6 brought. The npm package is `@opencode/cli`; `opencode-ai` ends with version 1.
- **Project config loads from every folder up to the root**: `.opencode`, `opencode.json` and `opencode.jsonc`, each able to add plugins. A worker refuses a branch or main checkout that holds one.
- **`OPENCODE_CONFIG_DIR` replaces the global config folder**, which the worker's hook check reads, so the terminal provider sets it for the window.
- **The database** (`opencode.db`) of version 2 holds `session_v2`, `session_message` and `session_part`. A session it moved from version 1 has its parts in `data.content` of the message, in place of `session_part`. The usage scan and the transcripts read these three (`packages/monitor/src/scan/opencode.mts`, `transcripts.mts`).
- **Usage limits** end a run with an `error` event whose `error.type` is a `provider.*` limit type (`LIMITS` in `opencode.mts`); OpenCode retries a passing rate limit itself.

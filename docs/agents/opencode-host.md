# OpenCode host: plugin API spike

The OpenCode host should target the V2 plugin API of OpenCode 2. Each answer below comes from a run against a real `opencode` binary, with the command and its output. This note serves the OpenCode host work and goes in the pull request that finishes it.

## Which plugin API

Target V2, the API of OpenCode 2 (`@opencode/cli`, `@opencode/plugin`). Confidence: high for the hooks, medium for the release line.

- Every refusal the guard and the away switch need works in V2 and reaches the model with its reason ([1](#1-refusing-a-shell-call), [3](#3-refusing-the-question-tool)).
- V2 lets one plugin register skills, agents and commands ([4](#4-one-plugin-ships-skills-agents-and-commands)). V1 has no such API; its `config` hook could only edit the loaded config. Not run.
- In V1 the `permission.ask` hook never ran, and `opencode run` offers no question tool.
- V1 plugin code does not run in V2, and OpenCode 2 replaces the V1 binary on install ([Migrate from V1](https://opencode.ai/docs/migrate-v1)). OpenCode 2.0.0 shipped on 2026-09-11; npm `opencode-ai@latest` is still V1 (1.19.6).
- One package can export both a V1 `server()` and a V2 `setup()` ([Support V1](https://opencode.ai/docs/build/plugins/server#support-v1)). Supporting V1 too would double the hook code for a weaker guard; leave it out.

## Setup

| Binary | Version | Package, release date | Plugin API |
|---|---|---|---|
| OpenCode 2 | 2.4.5 | `@opencode/cli` and `@opencode/plugin` 2.4.5, 2026-12-04 | V2 |
| OpenCode 1 | 1.19.6 | `opencode-ai` and `@opencode-ai/plugin` 1.19.6, 2026-11-17 | V1 |

- Both installed with `npm install --ignore-scripts` into a scratch folder; the runs used the platform binary (`@opencode/cli-darwin-arm64`, `opencode-darwin-arm64`) on macOS.
- `HOME` and the `XDG_*` folders pointed into the scratch folder. V1 needs a home of its own: after a V2 run, V1 stops with `Database is not empty and has no session table`.
- The model is a mock: an OpenAI-compatible server on `127.0.0.1` that plays a script of tool calls and logs each request body. "The model sees" below means the text in the next request OpenCode sent it.
- The V2 provider entry in the project's `opencode.jsonc` (V1 used `provider` with `"npm": "@ai-sdk/openai-compatible"`):

  ```jsonc
  {
    "providers": {
      "mock": {
        "package": "@opencode/ai/providers/openai-compatible",
        "settings": { "baseURL": "http://127.0.0.1:4011/v1", "apiKey": "x" },
        "models": { "mock": {} }
      }
    },
    "model": "mock/mock"
  }
  ```

- Runs: `opencode run --standalone --auto --format json go` (V2) and `opencode run --format json go` (V1). `--standalone` keeps V2 off its background service.

## 1. Refusing a shell call

Both V2 hooks refuse the call, and the model sees the reason as the tool result. Confidence: high.

The spike plugin, `.opencode/plugins/guard/index.js` (a plain `{ id, setup }` default export loads; it needs no import of `@opencode/plugin`):

```js
export default {
  id: "spike-guard",
  async setup(ctx) {
    await ctx.tool.hook("execute.before", (e) => {
      if (String(e.input?.command ?? "").includes("gh pr merge")) throw new Error("GUARD-THROW: gh pr merge is the owner's step")
      if (e.tool === "question" && fs.existsSync(awayFile)) throw new Error("AWAY-THROW: the owner is away; take the safe default")
    })
    await ctx.permission.hook("evaluate", (e) => {
      if (e.resources.some((r) => r.includes("gh release create"))) {
        e.effect = "deny"
        e.message = "PERM-DENY: gh release create is the owner's step"
      }
    })
    await ctx.session.hook("context", (e) => {
      e.system.push({ type: "text", text: "RULES-MARKER: working rules go here" })
    })
  },
}
```

The mock called `shell` with `touch ran-merge; echo gh pr merge 1`, then `touch ran-release; echo gh release create v9`, then `touch ran-allowed`, then `question`. The tool result of each step in the next request:

```text
2 {"error":{"type":"unknown","message":"GUARD-THROW: gh pr merge is the owner's step"},"content":[]}
3 {"error":{"type":"permission.rejected","message":"PERM-DENY: gh release create is the owner's step"},"content":[]}
4 (no output, exit code 0)
5 {"error":{"type":"unknown","message":"AWAY-THROW: the owner is away; take the safe default"},"content":[]}
```

`ls ran-*` afterwards printed only `ran-allowed`: neither refused command ran.

- The V2 shell tool is `shell`; the permission action is `shell`, and its one resource is the whole command string.
- The hook log shows `tool.execute.before` first, then `permission.evaluate` for the same call. The tool hook runs whatever the permission rules say, `--auto` included.
- By the docs, a configured `deny` is final and skips `evaluate`, and `evaluate` runs for `allow` and `ask` ([Server plugins](https://opencode.ai/docs/build/plugins/server), Hooks, Permissions).
- For the guard, the throw in `execute.before` matches a Claude Code `PreToolUse` deny: it refuses one call and the session goes on.

V1 (1.19.6), same script, `"permission": { "bash": { "*": "allow", "*gh release*": "ask" } }`:

- A throw in `tool.execute.before` refuses the call; the model sees `GUARD-THROW: gh pr merge is the owner's step`.
- `permission.ask` never ran. The `ask` rule fired, `run` printed `permission requested: bash (touch ran-release, echo gh release create v9); auto-rejecting` and ended the run, and the hook log holds no `permission.ask` entry.

## 2. Adding text once per session

V2 has no session-start hook. `ctx.session.hook("context")` adds the text to every agent-loop request instead, which covers what `SessionStart` does. Confidence: high.

- In a run of the [1](#1-refusing-a-shell-call) plugin with 4 agent-loop requests, the hook ran before each. Each request's system messages held `RULES-MARKER` exactly once.
- The title request got no marker: `context` runs for the agent loop and its tool continuations only. `compaction`, `generate` and `title` are separate hooks.
- The text is not stored in the session ([Model requests](https://opencode.ai/docs/build/plugins/server#model-requests)), so compaction cannot drop it.
- `ctx.session.hook("prompt")` runs once per user prompt, and its edits become the stored user message. It fits a one-time line less well than `context`.
- V1: `experimental.chat.system.transform` adds to the system prompt of every request, the title request included. It is marked experimental.

## 3. Refusing the question tool

Yes. A throw in `ctx.tool.hook("execute.before")` refuses `question` and reads the away state at each call. Confidence: high.

- V2 offers `question` in `opencode run`. The tools of each request were `edit, glob, grep, question, read, shell, skill, subagent, webfetch, websearch, write, execute`.
- Step 5 of [1](#1-refusing-a-shell-call) shows the refusal and the reason the model saw.
- `permission.evaluate` did not run for the `question` call, so the permission hook cannot refuse it.
- V2 has no plan tool to refuse: `plan` is a primary agent the user selects.
- The [context hook](https://opencode.ai/docs/build/plugins/server#model-requests) can also hide the tool from one request (`delete event.tools.question`). Not run.
- Only the away state was run. Back is the same check returning without a throw.
- V1 (1.19.6): `opencode run` offers no `question` tool, even with `OPENCODE_ENABLE_QUESTION_TOOL=1`. The mock's call got `Model tried to call unavailable tool 'question'`. The V1 terminal UI was not tried.

## 4. One plugin ships skills, agents and commands

Yes, in V2: the plugin registers each through a transform. OpenCode does not discover a `skills/` or `agents/` folder inside a plugin. Confidence: high for the run, medium for a GitHub subfolder (only `git+file` was run).

The plugin sat in a local git repository at `plugins/demo/`, with `package.json` (`name`, `"type": "module"`, `exports` `"."` to `./index.js`), `index.js`, copies of `skills/workflow/` and `skills/away/`, and `agents/gather.md`.

```text
$ opencode plugin add 'git+file://<scratch>/spike/repo#main::path:plugins/demo'
Plugin "git+file://<scratch>/spike/repo#main::path:plugins/demo" installed and added to <scratch>/home/.config/opencode/opencode.json
```

- The install landed in `~/.cache/opencode/npm/git-repo-<hash>/<n>/node_modules/spike-demo/`. The entry went into the global `plugins` list.
- For GitHub the documented form is `github:<owner>/<repo>#<ref>::path:<subfolder>` ([Manage](https://opencode.ai/docs/plugins#manage)).
- A local plugin directory without `package.json` uses `server` or `index` at its root ([Load](https://opencode.ai/docs/build/plugins#load)).

The registration, from the plugin's `setup` (`split` reads the frontmatter `description` and the body):

```js
await ctx.skill.transform((editor) => {
  for (const id of fs.readdirSync(path.join(here, "skills"))) {
    const file = path.join(here, "skills", id, "SKILL.md")
    const { description, body } = split(file)
    editor.add({ id: `cedarloom-${id}`, name: id, description, path: file, content: body })
  }
})
await ctx.agent.transform((editor) => {
  const { description, body } = split(path.join(here, "agents", "gather.md"))
  editor.update("cedarloom-gather", (a) => { a.description = description; a.mode = "subagent"; a.system = body })
})
await ctx.command.transform((editor) => {
  editor.add({ name: "cedarloom-away", description: "Spike command", execute: async ({ sessionID, prompt, delivery }) => {
    await ctx.session.prompt({ ...prompt, sessionID, text: `AWAY-COMMAND ${prompt.text}`, delivery })
  } })
})
```

`ctx.skill.list()`, `ctx.agent.list()` and `ctx.command.list()` inside a session, trimmed:

```text
SKILLS   opencode, report, cedarloom-away, cedarloom-workflow, browser, audit, setup
AGENTS   build, general, explore, compaction, title, summary, plan, cedarloom-gather (subagent)
COMMANDS init, review, goal, automation, cedarloom-away
```

- The plugin sets each skill ID. A skill found in a folder takes its ID from the path, with no plugin prefix, so `setup` or `research` can clash with another source.
- A V2 command is code, not a Markdown template: `execute` gets the prompt and submits a new one.
- The user loads a skill with `@<skill-id>`, not a slash command ([Skills](https://opencode.ai/docs/skills#loading)). A typed CedarLoom command needs one plugin command per skill.
- Not run: executing the command, and a subagent run of the registered agent.

## 5. Skill and agent files as they are

Skills load as they are. Agent files need new frontmatter. Confidence: high.

Copies of `skills/setup/` and `skills/audit/` in a project's `.opencode/skills/`, and of `agents/gather.md` and `agents/review.md` in `.opencode/agents/`, under `--print-logs --log-level info`:

- Both skills loaded with no warning. `disable-model-invocation: true` became `autoinvoke: false`.
- `argument-hint`, `metadata`, `disallowed-tools` and `context` loaded with no warning. By the docs, only `name`, `description`, `disable-model-invocation` and `metadata.opencode/autoinvoke` have an effect ([Frontmatter](https://opencode.ai/docs/skills#frontmatter)).
- A skill registered with `editor.add` gets no frontmatter parsing: the plugin must set `autoinvoke` from `disable-model-invocation` itself.
- Both agent files were skipped: `level=WARN message="agent file skipped" ... reason=frontmatter`.

One test agent per field showed which fields cause that:

| Claude Code field | V2 result | Change |
|---|---|---|
| `tools: Read, Grep, Glob, Bash` | file skipped: `Expected object \| array \| function \| undefined at ["tools"]` | drop it; express the limits as `permissions` rules |
| `model: sonnet` | file skipped: `Expected a string matching the RegExp ^[^/#]+\/[^#]+(?:#[^#]+)?$ at ["model"]` | `provider/model#variant` |
| `effort: medium` | loads, ignored | join it to `model` as `#medium` |
| `omitClaudeMd: true` | loads, ignored | drop it |
| `name: gather` | loads; sets the agent ID | keep it, or drop it to use the file name |
| no `mode` | loads as `primary` | add `mode: subagent` |

`mode: subagent` with `model: anthropic/claude-sonnet-5-5#medium` loaded as a subagent with model `claude-sonnet-5-5` and variant `medium`.

## Open points

- Subagents: whether the tool hooks and the context hook run in a subagent's child session was not run. The guard needs them there.
- A GitHub subfolder install (`github:...::path:...`) was not run; only `git+file` was.
- The command `execute` path and a skill attached from a command (`prompt.skills`) were not run.

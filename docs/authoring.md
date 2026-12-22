# Authoring instruction text

Rules for the text the plugin loads into a session. `.github/scripts/skill-lint.mjs` checks the budgets. Which controls are instructions and which are code: [Principles](https://cedarloom.github.io/cedarloom/principles#enforced-by-code-or-by-instructions).

## Budgets

Budgets count the words of the body after the front matter, the same on every agent without a tokenizer. Above the budget the lint warns, above the cap it fails.

| Text | Budget | Cap |
|---|---|---|
| `SKILL.md` | 1,200 | 3,000 |
| Skill reference file (any other `.md` in a skill folder) | 1,500 | 3,000 |
| Workflow entry skill: every file in `skills/workflow/` | 450 | 900 |
| Subagent prompt (`plugins/*/instructions/agents/`) | 400 | 600 |
| Rules file (`plugins/*/instructions/`) | 450 | 600 |
| Working rules (`plugins/cedarloom/instructions/global.md` with the body of `style.md`, their section Write for the reader) | 743 | 743 |
| Listed description of a skill or an agent | 300 characters | 1,024 characters |

A file the owner allows over its cap is listed in `AT_SIZE` in the lint at that size: it may shrink, never grow. When it shrinks, lower its entry in the same change, or remove the entry once the file fits its cap.

## Structure

- A skill folder holds the [Agent Skills layout](https://agentskills.io/specification#directory-structure): `SKILL.md`, `agents/` with the Codex `openai.yaml`, `scripts/` for its `.mts` scripts, `references/` for the Markdown it links and `assets/` for the templates it hands on. Skill text names a script from a skill folder placeholder, such as `<skill folder>/scripts/<name>.mts`, and the lint checks that each such path resolves. A script's opening comment is its usage: `help()` of `core/help.mts` prints it for `--help` as the first argument, and the lint runs each script that reads its arguments (`process.argv` or `parseArgs`) with `--help` in an empty folder, wanting exit 0 and a usage line that names `node <script>`.
- `SKILL.md` is the overview: when the skill applies, its steps, and a link to each file in `references/` and `assets/` with when to read it. Those files link no Markdown file but `SKILL.md`, and name another reference by its file name: one level deep ([file references](https://agentskills.io/specification#file-references)), so the model reads each one whole instead of following a chain. The lint checks both.
- A reference file over 1,000 words opens with a `Contents:` line of links to its sections, so a partial read still shows what the file holds.
- One job per skill.
- Text that must survive a long session goes in the first 5,000 tokens of a skill: after compaction, Claude Code attaches each invoked skill again, cut to that length.

## Front matter

- A skill's front matter holds only the keys of Claude Code's [skill front matter](https://code.claude.com/docs/en/skills#frontmatter-reference); Codex reads `name`, `description` and `metadata`. CedarLoom's own field goes under `metadata` as a string: `writes` for [Skills](skills.md). The lint flags a missing `name` or `description` and a `compatibility` outside 1 to 500 characters, which the [Agent Skills format](https://agentskills.io/specification) requires: a warning in other repositories, an error here.
- An agent's front matter holds only the keys of the [subagent front matter](https://code.claude.com/docs/en/sub-agents#frontmatter-reference) that plugin agents read.
- The lint refuses any other key.

## Descriptions

- Third person ("Reviews a pull request ..."), never "I", "my", "you" or "your": the description goes into the system prompt.
- The use case first, then a sentence of its own that starts with "Use when", "Use before" or "Use for": the trigger the model's listing, the `/` menu and [Skills](skills.md) all show. No trigger text elsewhere: no agent shows `metadata` to the model ([Optimizing descriptions](https://agentskills.io/skill-creation/optimizing-descriptions)).
- An agent's listing can cut a long description short, so the details come last.

## Invocation

- Every skill sets `disable-model-invocation: true` ([Skills](skills.md)): Claude Code leaves it out of the model's listing and its Skill tool refuses it. For Codex the lint requires `policy.allow_implicit_invocation: false` in the skill's OpenAI YAML, beside `interface.display_name` and `interface.short_description` for the Codex picker ([Codex skills](https://developers.openai.com/codex/skills)).
- A text never tells the agent to start another skill. It names that skill's file as the first instruction of its step ("Read `<path>` now and follow it"), or runs the skill's script: `node <skill folder>/../../core/skill-run.mts <skill> <script> [<argument>...]`, the script by its file name in the skill's `scripts/`, such as `shape shape.mts render <payload file>`, finds the installed `@cedarloom/skills`.

## Writing

- No restating: each fact lives in the one file that owns it, and other files link to it. No recap of headings, code, labels or another file.
- Scripts and hooks over wording: a rule that a script, hook or check can enforce goes there, and the text names it at most.
- A change removes as much as it adds: new instruction text replaces or tightens old text, so the totals hold.

Sources: [Claude Code skills](https://code.claude.com/docs/en/skills), [Agent Skills best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices).

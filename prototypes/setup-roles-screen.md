# PROTOTYPE: setup discovery screen (throwaway, never merged)

Question: what does `/cedarloom:setup` show when it finds the hosts, their models and any switcher, and proposes a ranked candidate list per role?

Verdict: variant A (one table, one question) with fallback candidates proposed on other installed hosts. Variants B (one question per role) and C (changes only) were rejected.

Built from one real machine's findings: Claude Code 2.1.334 with cswap 1.5.0 holding 7 accounts, Codex 0.174.0 without a switcher, Antigravity 1.5.25 (`agy models`: 20 models, Claude Opus and Sonnet 5.5 among them; `agy usage --json`: a Gemini group and a Claude group, each with a 5-hour and a weekly window). Codex models were not read (they need the app-server).

## Variant A (chosen)

```
CedarLoom setup: hosts on this machine

 host        version  switcher        room now
 claude      2.1.334  cswap, 7 acc.   5 of 7 under the lines
 codex       0.174.0  none            not read (app-server)
 antigravity 1.5.25   none            Gemini 97% 5h, 71% wk
                                      Claude 100% 5h, 50% wk

Proposed roles (first with room wins)
 build   1 claude opus medium
         2 antigravity claude-opus-5-5-medium
 review  reviewer 1: claude opus medium
                     > antigravity claude-opus-5-5-medium
         reviewer 2: command agy gemini-4-neon-high (kept)
 light   1 claude sonnet medium
         2 antigravity gemini-4-neon-medium
 verifier  claude opus (derived)

Not proposed: codex (no model list read).

? Write these roles to the machine config?
  1 Write them (Recommended)
  2 Keep my current roles
  3 Edit: name what to change
```

What "Write them" puts into the machine config's `models`:

```json
{
  "build": [
    { "host": "claude", "model": "opus", "effort": "medium" },
    { "host": "antigravity", "model": "claude-opus-5-5-medium" }
  ],
  "review": [
    [
      { "host": "claude", "model": "opus", "effort": "medium" },
      { "host": "antigravity", "model": "claude-opus-5-5-medium" }
    ],
    { "command": "agy -p \"$(cat)\" --model gemini-4-neon-high --sandbox --print-timeout 900s" }
  ],
  "light": [
    { "host": "claude", "model": "sonnet", "effort": "medium" },
    { "host": "antigravity", "model": "gemini-4-neon-medium" }
  ]
}
```

## Variant B (rejected): one question per role

```
? build: which candidates, first wins?
  [x] claude opus medium
  [x] antigravity claude-opus-5-5-medium
  [ ] antigravity gemini-4-neon-high
  [ ] codex (host default model)
? review: reviewer 1 candidates?  ...
? light: which candidates?  ...
? Write these roles?  Write / Cancel
```

## Variant C (rejected): changes only

```
Found: claude (cswap, 7 accounts), codex, antigravity.
Changes to the machine config:
 models.build      + { host: antigravity, model: claude-opus-5-5-medium }
 models.review[0]  + { host: antigravity, model: claude-opus-5-5-medium }
 models.light      + { host: antigravity, model: gemini-4-neon-medium }
Unchanged: review[1] (agy command).
? Apply these changes?  Apply / Skip
```

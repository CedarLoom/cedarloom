# Orca sessions

What the away hook (`plugins/cedarloom/hooks/ask/ask-core.mts`) reads to tell an Orca session nobody answers in from the owner's chat. Read on 2026-12-21 with Orca 1.4.287, from the environment of the running `claude` processes (`ps eww`) on macOS only.

| Session | `CLAUDE_CODE_ENTRYPOINT` | `ORCA_STRUCTURED_SESSION` | `ORCA_TERMINAL_HANDLE` |
| --- | --- | --- | --- |
| Dispatched worker | `orca` | `1` | `structworker_<id>` |
| Owner's chat and coordinator | `orca` | `1` | unset |

- Every structured Orca session sets the entrypoint `orca` and `ORCA_STRUCTURED_SESSION=1`, so neither tells a worker apart; only the `structworker_` handle does. A terminal session sets neither.
- The owner's chat and a coordinator look alike in their environment, and both stay attended.
- `ORCA_AGENT_SESSION_ID` is set in every structured session, so it tells nothing either.
- The hook refuses the question tool and plan mode in a worker, and an `off` typed into it changes nothing.

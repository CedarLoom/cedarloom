# Orca sessions

What the away hook (`plugins/cedarloom/hooks/ask/ask-core.mts`) reads to tell an Orca session nobody answers in from the owner's chat. Read on 2026-12-21 on macOS, Orca 1.4.287, from the environment of the running `claude` processes (`ps eww`), 35 sessions.

| Session | `CLAUDE_CODE_ENTRYPOINT` | `ORCA_STRUCTURED_SESSION` | `ORCA_TERMINAL_HANDLE` |
| --- | --- | --- | --- |
| Dispatched worker (25 of 35) | `orca` | `1` | `structworker_<id>` |
| Owner's chat and coordinator (9 of 35) | `orca` | `1` | unset |

- Every Orca session sets the entrypoint `orca` and `ORCA_STRUCTURED_SESSION=1`, so neither tells a worker apart; only the `structworker_` handle does.
- The owner's chat and a coordinator look alike in their environment, and both stay attended.
- A worker's `ORCA_AGENT_SESSION_ID` is set in every Orca session too.
- The hook refuses the question tool and plan mode in a worker, and an `off` typed into it changes nothing.

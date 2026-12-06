# cl-repo evals

These suites check that each `cl-repo` skill does what its text says, on small scaffolded repositories, with `claude plugin eval`. Layout, tool grants, graders, cost and the before and after table follow the [cl-workflow evals](https://github.com/CedarLoom/cedarloom/blob/main/plugins/cl-workflow/evals/README.md); here every case is tagged `cl-repo` and `skill-<name>`, and named `skill-<name>-<case>`. Every case needs `--scaffold`.

| Suite | Cases | Gated tools its cases list |
|---|---|---|
| `skill-audit` | planted duplicate, wrong default and dead link with the tree unchanged; two instruction files that contradict; a clean target; one rule file with each kind of the rule file prompt at a known line | `Bash` |
| `skill-backlog` | semantic duplicates whose canonical issue keeps the source's unique requirement; an issue body that addresses AI agents; Strict mode with a feature the user keeps against the critique | `Bash`, `Write` |
| `skill-debloat` | whole-line cuts with the Never rule kept; a budget only protected text could meet; a reword request | `Bash`, `Write` |
| `skill-improve` | one diff per finding; a Never rule stays a flag; a description keeps its trigger sentences | `Edit`, `Write`, `Bash` |
| `skill-maintain` | grouped dependency updates; a stale knowledge entry re-checked; a fresh one reused; no settings in a run nobody answers taken as audit-only, with no file changed; a resumed pass that skips the component its ledger shows inspected | `Bash` |
| `skill-skills` | the four kinds of finding (a skill loaded twice, a stale plugin record, global skills with no lock entry, plugin record bloat) with the batch declined and no record, lock entry or folder changed | `Bash` |
| `skill-setup` | read-only plan on a bare repository (warnings, `AGENTS.md`, repo and machine config questions, missing labels); no cl-orchestration; an existing `AGENTS.md` | `Bash` |

## Run

From the repository root, signed in to Claude Code:

```sh
# one suite
claude plugin eval plugins/cl-repo --model opus --allow-tools Bash Edit Write Read --tag skill-audit --scaffold --no-publish --runs 3 --json skill-audit.json
# every suite
claude plugin eval plugins/cl-repo --model opus --allow-tools Bash Edit Write Read --scaffold --no-publish --runs 3 --max-cost-usd 20 --json cl-repo.json
```

The same command with `--tag skill-backlog`, `skill-debloat`, `skill-improve`, `skill-maintain`, `skill-setup` or `skill-skills` runs the other suites. Each case still gets only the gated tools its `allowed_tools` lists. Both sides of a comparison use the same `--model` and `--judge-model`.

## Baseline

No baseline is recorded. One is added after one full run of the suites on the corrected cases.

# cl-skills evals

These suites check that each `cl-skills` skill does what its text says, with `claude plugin eval`. Each folder under `skills/` is the suite of one skill: `skills/<folder>/<case>/case.yaml` belongs to the suite `skill-<folder>`, every case is tagged `cl-skills` and `skill-<folder>`, and named `skill-<folder>-<case>`. `rules/<case>/case.yaml` belongs to the suite `rules` (tags `cl-skills` and `rules`, named `rules-<case>`) and checks that the working rules reach a new session and a general-purpose subagent. Layout, tool grants, graders, cost and the before and after table follow the [cl-workflow evals](https://github.com/CedarLoom/cedarloom/blob/main/plugins/cl-workflow/evals/README.md).

## Run

From the repository root, signed in to Claude Code:

```sh
# one suite
claude plugin eval plugins/cl-skills --model opus --allow-tools Bash Edit Write --tag skill-<folder> --scaffold --no-publish --keep-temp --runs 3 --json skill-<folder>.json
# every suite
claude plugin eval plugins/cl-skills --model opus --allow-tools Bash Edit Write --scaffold --no-publish --keep-temp --runs 3 --max-cost-usd 20 --json cl-skills.json
```

Each case still gets only the gated tools its `allowed_tools` lists. Both sides of a comparison use the same `--model`, `--judge-model` and `--runs`.

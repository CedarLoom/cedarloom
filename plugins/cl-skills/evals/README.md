# cl-skills evals

This suite checks that the working rules reach a new session, with `claude plugin eval`. `rules/<case>/case.yaml` belongs to the suite `rules`; every case is tagged `cl-skills` and `rules`, and named `rules-<case>`. Layout, tool grants, graders, cost and the before and after table follow the [cl-workflow evals](https://github.com/CedarLoom/cedarloom/blob/main/plugins/cl-workflow/evals/README.md).

## Run

From the repository root, signed in to Claude Code:

```sh
claude plugin eval plugins/cl-skills --model opus --allow-tools Bash Edit Write --scaffold --no-publish --keep-temp --runs 3 --json cl-skills.json
```

Each case still gets only the gated tools its `allowed_tools` lists. Both sides of a comparison use the same `--model`, `--judge-model` and `--runs`.

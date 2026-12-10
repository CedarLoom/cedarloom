# Goal

1. Split the goal into issues of one pull request each, and show them in delivery order.
2. Create only those the user approves: the body from the template `node <workflow folder>/text.mts template issue <owner> <template file>` writes, its sections filled and passing `text.mts check <body file> <template file>`; on its exit 1, from `text.mts goal <fields file> <body file>`. Then `gh issue create -R <owner/repo> --title '<title>' --body-file <body file>`.
3. Set each created issue blocked by every created issue it needs merged first: `gh api -X POST repos/<owner/repo>/issues/<n>/dependencies/blocked_by -F issue_id=<id>`, `<id>` from `gh api repos/<owner/repo>/issues/<blocker> --jq .id`. Issues that can run in parallel get none. Report each relationship set.
4. Read the issues without a blocker as step 2's numbers do, then write briefs (step 3) and start workers (step 4) only for them. Report each blocked one with its blockers: once the user marks it ready ([Ready issues](https://github.com/CedarLoom/cedarloom/blob/main/docs/watcher.md#ready-issues)), the watcher starts it after its blockers close.

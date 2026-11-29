What: {{gate}} {{subject}}: <the decision in one sentence>

Context: <what led to the question and what is known, in two to five sentences; link the plan or report>

| Option | Impact | Trade-off |
|---|---|---|
| (a) <option> (Recommended) | <what happens> | <what it costs or rules out> |
| (b) <option> | <what happens> | <what it costs or rules out> |
| (c) Hold | Nothing changes | <what keeps waiting> |

Recommended: (a) <option>, because <reason>
Source: <URL, or file and line>
Confidence: <high, medium or low>
Why now: <what waits on it>

| Approval | |
|---|---|
| Work if approved | <n PRs, each under 1,000 lines, in owner/repo; order> |
| Runs on | <orchestrator model and effort>; phases: plan <model effort>, implement <model effort>, test <model effort>, review <model effort, depth> |
| Review | <fresh reviewer per PR and its level; plus the security review where it applies> |
| Merges | <who merges; parts left for the owner: workflows, Dependabot, settings, releases> |
| Owner steps | <bench, deploy, login, purchase; or none> |
| Cost | <sessions and an estimate; mark unverified> |
| Undo | <how each part is reversed> |

Answer: <in the local queue: run /cl-workflow:away off; in a repository: run /cl-workflow:away off in a clone of it, or comment on this issue "a" or "b" alone, or "Owner answer (date): a." with "b" in place of "a" and your own text after it>

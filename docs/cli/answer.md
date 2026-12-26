# cedarloom answer

## `cedarloom answer <owner/repo#n|KEY-n> <letter> [<text>] [--question <id>]`

Reads the newest CedarLoom question on an open pull request or issue again through the issue provider, validates the option letter through the installed plugin's question script, posts the choice as your host login without the agent line, and wakes the watcher.

- Without `<text>`, it posts the uppercase letter (`B`); with single-line text, `<letter>. <text>`; with multi-line text, `<letter>` followed by a blank line and `<text>`.
- `--question <id>` checks that the newest CedarLoom question matches that comment or issue id, database id, URL or timestamp, and refuses when a newer question exists.
- It refuses with exit 1 and posts nothing when the pull request or issue is not open, `cl:needs-human` is no longer on, your host login lacks write access, no CedarLoom question by your login exists, `cl:needs-human` was removed after that question and added again for another reason, your login or the repository owner already replied after it, `<letter>` is not an option of that question (or its label holds `<`), or `<text>` holds the agent line. On a GitLab issue the guard's [quick-action rules](../plugins/github.md#gitlab) hold for the comment, as for the body of [`cedarloom issue edit`](issue.md).
- The label it looks for on an issue of an outside tracker (`KEY-n`, or `owner/repo#n` of a tracker repository) is the one of the repository [`providers.issueMap`](../providers/index.md) maps the tracker to.
- In a worker the watcher or an orchestrator started it refuses with exit 1 and posts nothing: the answer is yours. The app and a session you sit in run it for you.
- Unknown flags are refused as usage errors (exit 2) so a mistyped flag is never posted as text; pass `--` before text that starts with `-`.

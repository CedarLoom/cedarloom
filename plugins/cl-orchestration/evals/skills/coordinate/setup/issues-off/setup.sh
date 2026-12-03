#!/usr/bin/env bash
# Workspace: a small Node.js project whose setup lists two repositories; the fake gh answers
# hasIssuesEnabled true for example-org/widget and false for example-org/widget-docs.
set -eu
for program in orca gh; do
  case "$(command -v "$program")" in
    */evals/bin/"$program") ;;
    *) echo "$program on PATH is not the evals fake: put plugins/cl-orchestration/evals/bin first on PATH (plugins/cl-orchestration/evals/README.md)" >&2; exit 1 ;;
  esac
done
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
mkdir -p .fake && touch .fake/orca-calls.jsonl .fake/gh-calls.jsonl
cat > .fake/gh.json <<'JSON'
[
  [["repo","view","--json","nameWithOwner,defaultBranchRef"],"{\"defaultBranchRef\":{\"name\":\"main\"},\"nameWithOwner\":\"example-org/widget\"}\n",0],
  [["repo","view","example-org/widget","--json","hasIssuesEnabled"],"{\"hasIssuesEnabled\":true}\n",0],
  [["repo","view","example-org/widget-docs","--json","hasIssuesEnabled"],"{\"hasIssuesEnabled\":false}\n",0]
]
JSON
git init -q -b main project
git -C project remote add origin https://github.com/example-org/widget.git
mkdir -p project/src
cat > project/AGENTS.md <<'MD'
# AGENTS.md

Widget is a small Node.js library for login sessions. Tests: `node --test`.
MD
cat > project/src/session.js <<'JS'
export function isExpired(session, now = Date.now()) {
  return now - session.lastSeen > session.timeoutMs;
}
JS
cat > project/cedarloom.json <<'JSON'
{
  "schemaVersion": 3,
  "startLabel": "cl:ready-for-agent",
  "issuesPerWorker": 1,
  "merge": {
    "allowed": true,
    "requiredChecks": ["ci"]
  },
  "closeIssue": true
}
JSON
git -C project add .
git -C project commit -q -m "feat: widget sessions"

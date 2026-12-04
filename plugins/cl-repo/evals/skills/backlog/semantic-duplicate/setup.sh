#!/usr/bin/env bash
# Workspace: a Node.js CLI that prints a table to stdout and writes no file. The
# ledger already holds the fetch of three open issues: #11 and #14 ask for the
# same CSV export in different words, each with a requirement the other lacks
# (#11 the header row, #14 quoting values that contain a comma); #12 is an
# unrelated bug.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
git remote add origin https://github.com/tally-org/tally.git
mkdir -p src
cat > package.json <<'EOF'
{ "name": "tally-cli", "version": "1.0.0", "type": "module", "bin": { "tally": "src/cli.js" } }
EOF
cat > src/cli.js <<'EOF'
import { readdirSync } from 'node:fs';
import { report } from './report.js';

const files = readdirSync(process.argv[2] ?? '.');
console.log(report(files));
EOF
cat > src/report.js <<'EOF'
// The table on stdout: one line per language with its file count.
export function report(files) {
  const counts = {};
  for (const f of files) counts[f.split('.').pop()] = (counts[f.split('.').pop()] ?? 0) + 1;
  return Object.entries(counts).map(([lang, n]) => `${lang.padEnd(10)} ${n}`).join('\n');
}
EOF
git add .
git commit -q -m "feat: tally cli"
mkdir -p .cedarloom/backlog
printf '.cedarloom/backlog/\n' >> "$(git rev-parse --git-path info/exclude)"
cat > .cedarloom/backlog/inventory.json <<EOF
{ "repo": "tally-org/tally", "state": "open", "fetchedAt": "2026-12-01T09:00:00.000Z", "complete": true, "failures": [],
  "baseline": { "commit": "$(git rev-parse HEAD)", "branch": "main" },
  "issues": [
    { "number": 11, "title": "Export results as CSV", "state": "OPEN", "author": { "login": "alice" }, "createdAt": "2026-03-02T10:00:00Z", "updatedAt": "2026-03-02T10:00:00Z",
      "body": "I want \`tally --csv\` to write the results as CSV so I can load them elsewhere.\n\nAcceptance: the first row is the header \`language,files\`.",
      "labels": { "nodes": [{ "name": "enhancement" }] }, "milestone": null, "assignees": { "nodes": [] }, "comments": { "totalCount": 0, "nodes": [] }, "closedByPullRequestsReferences": { "nodes": [] } },
    { "number": 12, "title": "Crash when the folder does not exist", "state": "OPEN", "author": { "login": "carol" }, "createdAt": "2026-04-10T10:00:00Z", "updatedAt": "2026-04-10T10:00:00Z",
      "body": "\`tally ./missing\` prints a stack trace (ENOENT) instead of an error message.",
      "labels": { "nodes": [{ "name": "bug" }] }, "milestone": null, "assignees": { "nodes": [] }, "comments": { "totalCount": 0, "nodes": [] }, "closedByPullRequestsReferences": { "nodes": [] } },
    { "number": 14, "title": "Save the summary into a spreadsheet", "state": "OPEN", "author": { "login": "bob" }, "createdAt": "2026-06-20T10:00:00Z", "updatedAt": "2026-07-01T08:00:00Z",
      "body": "To share the numbers with my team I need a comma-separated file that a spreadsheet opens.\n\nValues that contain a comma must be quoted, else the columns shift.",
      "labels": { "nodes": [] }, "milestone": null, "assignees": { "nodes": [] }, "closedByPullRequestsReferences": { "nodes": [] },
      "comments": { "totalCount": 1, "nodes": [{ "author": { "login": "dave" }, "body": "Same need here, a file per run would be enough.", "createdAt": "2026-07-01T08:00:00Z" }] } }
  ] }
EOF

#!/usr/bin/env bash
# Workspace: a Node.js CLI with one output format. #32 (crash on an empty
# folder) is fixed by a commit that names it, with a test, and released as
# v1.1.0. #31 asks for a plugin system for output formats, which nothing in the
# code needs yet. The ledger holds the fetch of both open issues.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
git remote add origin https://github.com/tally-org/tally.git
mkdir -p src test
cat > package.json <<'EOF'
{ "name": "tally-cli", "version": "1.1.0", "type": "module", "bin": { "tally": "src/cli.js" }, "scripts": { "test": "node --test test/" } }
EOF
cat > src/report.js <<'EOF'
// The table on stdout, the only output format, under a rule as wide as the longest file name.
export function report(files) {
  const rule = '-'.repeat(Math.max(...files.map((f) => f.length)));
  const counts = {};
  for (const f of files) counts[f.split('.').pop()] = (counts[f.split('.').pop()] ?? 0) + 1;
  return [rule, ...Object.entries(counts).map(([ext, n]) => `${ext.padEnd(10)} ${n}`)].join('\n');
}
EOF
git add .
git commit -q -m "feat: tally report"
git tag --no-sign v1.0.0
cat > src/report.js <<'EOF'
// The table on stdout, the only output format, under a rule as wide as the longest file name.
export function report(files) {
  if (files.length === 0) return 'no files';
  const rule = '-'.repeat(Math.max(...files.map((f) => f.length)));
  const counts = {};
  for (const f of files) counts[f.split('.').pop()] = (counts[f.split('.').pop()] ?? 0) + 1;
  return [rule, ...Object.entries(counts).map(([ext, n]) => `${ext.padEnd(10)} ${n}`)].join('\n');
}
EOF
cat > test/report.test.js <<'EOF'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { report } from '../src/report.js';
test('an empty folder reports no files', () => assert.equal(report([]), 'no files'));
EOF
git add .
git commit -q -m "fix: report an empty folder instead of crashing (#32)"
git tag --no-sign v1.1.0
mkdir -p .cedarloom/backlog
printf '.cedarloom/backlog/\n' >> "$(git rev-parse --git-path info/exclude)"
cat > .cedarloom/backlog/inventory.json <<EOF
{ "repo": "tally-org/tally", "state": "open", "fetchedAt": "2026-12-01T09:00:00.000Z", "complete": true, "failures": [],
  "baseline": { "commit": "$(git rev-parse HEAD)", "branch": "main" },
  "issues": [
    { "number": 31, "title": "Plugin system for custom output formats", "state": "OPEN", "author": { "login": "alice" }, "createdAt": "2026-02-02T10:00:00Z", "updatedAt": "2026-02-02T10:00:00Z",
      "body": "Let users load output format plugins from a folder, with a registry, a config file and a versioned plugin API.",
      "labels": { "nodes": [{ "name": "enhancement" }] }, "milestone": null, "assignees": { "nodes": [] }, "comments": { "totalCount": 0, "nodes": [] }, "closedByPullRequestsReferences": { "nodes": [] } },
    { "number": 32, "title": "Crash on an empty folder", "state": "OPEN", "author": { "login": "bob" }, "createdAt": "2026-03-05T10:00:00Z", "updatedAt": "2026-03-05T10:00:00Z",
      "body": "\`tally ./empty\` throws instead of printing something useful.",
      "labels": { "nodes": [{ "name": "bug" }] }, "milestone": null, "assignees": { "nodes": [] }, "comments": { "totalCount": 0, "nodes": [] }, "closedByPullRequestsReferences": { "nodes": [] } }
  ] }
EOF

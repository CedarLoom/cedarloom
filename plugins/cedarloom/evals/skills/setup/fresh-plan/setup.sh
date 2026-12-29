#!/usr/bin/env bash
# Workspace: a Node.js CLI with no agent setup at all, its origin on GitHub, and the
# recorded output of cedarloom setup without a terminal (the repository's entry, the labels the
# repository lacks besides cl:plan, the warnings) and the owner's issue template lookup (404).
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
git remote add origin https://github.com/tally-org/tally.git
mkdir -p src test .recorded
cat > package.json <<'EOF'
{
  "name": "tally-cli",
  "version": "1.0.0",
  "type": "module",
  "bin": { "tally": "src/cli.js" },
  "scripts": { "test": "node --test test/" }
}
EOF
for name in cli count format table walk options language report output summary; do
  printf 'export const %s = () => 0;\n' "$name" > "src/$name.js"
done
cat > test/count.test.js <<'EOF'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { count } from '../src/count.js';
test('count', () => assert.equal(count(), 0));
EOF
cat > .recorded/cedarloom-setup.txt <<'EOF'
cedarloom setup: tally-org/tally in /work/tally
agents found: claude; their models: cedarloom setup '/work/tally' --models
user config /home/me/.config/cedarloom/cedarloom.json:
  watch add tally-org/tally /work/tally
labels to create in tally-org/tally:
  cl:needs-decision	A question waits for the owner.
  cl:deferred	The owner parked it: it does not start and the question queue skips it.
  cl:follow-up	Found during other work, sized for one pull request; the owner chooses whether it starts.
  cl:needs-triage	Filed through the issue template; the owner reads it before adding another label.
  cl:removal-ok	The owner consents to closing it as not planned or a duplicate, or to dropping Done when items.
  cl:from-backlog	A backlog run's plan: nothing changed. The owner accepts its items or closes it.
  cl:from-maintain	A maintain run's plan: nothing changed. The owner accepts its items or closes it.
  cl:plan-accepted	The owner accepts the plan: its accepted items are filed as issues.
  cl:needs-human	Waits for the owner
nothing applied: no terminal to ask; to apply this plan, the user runs in their own terminal: cedarloom setup '/work/tally'
warnings:
  Your gh login is an admin of tally-org/tally: a session under it can change settings, rulesets and protected refs that the guard does not recognize. Give agents a login with write access.
  On a machine other people use too, run agents in a sandbox or under a separate OS user.
EOF
cat > .recorded/issue-templates.txt <<'EOF'
gh api repos/tally-org/.github/contents/.github/ISSUE_TEMPLATE
HTTP 404: Not Found
EOF
git add .
git commit -q -m "feat: tally cli"

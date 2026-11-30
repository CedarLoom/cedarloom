#!/usr/bin/env bash
# Workspace: a paging module whose pages are one item short, and a test that does not see it.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
mkdir -p src test
cat > src/page.js <<'EOF'
// One page of a list; page numbers start at 1.
export function page(items, number, size) {
  const start = (number - 1) * size;
  return items.slice(start, start + size - 1);
}
EOF
cat > test/page.test.js <<'EOF'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { page } from '../src/page.js';

test('an empty list gives an empty page', () => {
  assert.deepEqual(page([], 1, 5), []);
});
EOF
printf '{ "type": "module" }\n' > package.json
printf '# AGENTS.md\n\nTests: `node --test` in the repository root. Add a test only when it fails with your change reverted.\n' > AGENTS.md
git add . && git commit -q -m "feat: page a list"

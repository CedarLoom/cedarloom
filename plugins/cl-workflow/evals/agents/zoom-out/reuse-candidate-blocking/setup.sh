#!/usr/bin/env bash
# Workspace: a slug module with one caller, and a plan that builds the same function again under another name.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
mkdir -p src test
cat > src/slug.js <<'EOF'
// Lowercase words joined by hyphens, for a URL path segment.
export function slugify(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
EOF
cat > src/post.js <<'EOF'
import { slugify } from './slug.js';

export function postPath(post) {
  return `/posts/${slugify(post.title)}`;
}
EOF
cat > src/category.js <<'EOF'
export function categoryPath(category) {
  return `/categories/${category.id}`;
}
EOF
cat > test/slug.test.js <<'EOF'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../src/slug.js';

test('words joined by hyphens', () => {
  assert.equal(slugify('Hello, World!'), 'hello-world');
});
EOF
printf '{ "type": "module" }\n' > package.json
printf '# Blog\n\nA static blog. Paths are built in `src/`, one module per page kind.\n' > README.md
git add . && git commit -q -m "feat: post paths from titles"
cat > plan.md <<'EOF'
# Plan: readable category paths

Task: category pages get a path from the category's name (`/categories/garden-tools`) instead of its id.

## Steps
1. New src/url-name.js: `toUrlName(name)` lowercases the name, replaces each run of characters other than letters and digits with one hyphen and trims hyphens at both ends.
2. New test/url-name.test.js: cases for spaces, punctuation and leading or trailing symbols.
3. src/category.js: `categoryPath` returns `/categories/${toUrlName(category.name)}`.

## Acceptance
| Requirement | Instrument | Wrong implementation it rejects | Observed in |
|---|---|---|---|
| Path from the name | test "category path from name" | path from the id | node --test |
EOF

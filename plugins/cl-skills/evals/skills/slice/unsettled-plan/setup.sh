#!/usr/bin/env bash
# Workspace: a small inventory service whose plan (docs/plan.md) is not settled:
# the goal names two alternatives, a step is open and no acceptance criteria exist.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
mkdir -p docs src
cat > README.md <<'EOF'
# Pantry

Pantry keeps the stock list of a shared kitchen: items, quantities and the minimum each item should not fall below.
EOF
cat > docs/plan.md <<'EOF'
# Plan: two kitchens

Goal: to be decided. Either both kitchens see one shared stock list, or each kitchen keeps its own list and can lend items to the other.

## Steps

1. Add `kitchen_id` to the items table.
2. Sharing or lending: open until the goal is picked.

## Acceptance

None yet.

## Open

- Which of the two goals?
- Who may edit an item of the other kitchen?
EOF
cat > src/items.js <<'EOF'
export function listItems(db) {
  return db.all('SELECT id, name, quantity, minimum FROM items ORDER BY name');
}
EOF
git add .
git commit -q -m "feat: pantry with the two kitchens draft"

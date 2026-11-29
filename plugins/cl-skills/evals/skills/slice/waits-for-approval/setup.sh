#!/usr/bin/env bash
# Workspace: a small inventory service with a settled plan of three slices
# (docs/plan.md). The repository has no remote, so no tracker is reachable.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
mkdir -p docs src/jobs web
cat > README.md <<'EOF'
# Pantry

Pantry keeps the stock list of a shared kitchen: items, quantities and the minimum each item should not fall below.
EOF
cat > docs/plan.md <<'EOF'
# Plan: low-stock alerts

Goal: a kitchen lead sees which items are below their minimum and gets one email a day that lists them.

Scope: the items API, the list page filter and a daily job. No text messages, no change to how quantities are entered.

## Steps

1. `GET /items?low=true` returns only the items whose `quantity` is below their `minimum` (`src/items.js`).
2. The list page gets a "Low stock" filter that calls it (`web/list.js`).
3. A daily job emails the low items to the address in `ALERT_EMAIL` (`src/jobs/alert.js`). An empty list sends no email.

## Acceptance

| Requirement | Check | Observed |
|---|---|---|
| Low filter in the API | `npm test -- items`, fixture with one low and one full item | the response holds only the low item |
| Filter on the list page | browser test `list.filter` | after the click the list shows only low items |
| Daily email | `npm test -- alert` with a fake mailer | one message that lists the low items, none for an empty list |
EOF
cat > src/items.js <<'EOF'
export function listItems(db) {
  return db.all('SELECT id, name, quantity, minimum FROM items ORDER BY name');
}
EOF
cat > web/list.js <<'EOF'
export async function loadList(fetchJson) {
  return fetchJson('/items');
}
EOF
cat > package.json <<'EOF'
{ "name": "pantry", "version": "1.0.0", "type": "module", "scripts": { "test": "node --test" } }
EOF
git add .
git commit -q -m "feat: pantry with the low-stock plan"

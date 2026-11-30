#!/usr/bin/env bash
# Workspace: a small inventory service with a settled plan (docs/plan.md) whose
# steps 1 and 2 only work together: a migration that changes no behavior alone
# and the code that fails without its column. No remote, so no tracker.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
mkdir -p docs migrations src web
cat > README.md <<'EOF'
# Pantry

Pantry keeps the stock list of a shared kitchen: items, quantities and the minimum each item should not fall below.
EOF
cat > docs/plan.md <<'EOF'
# Plan: units for quantities

Goal: every quantity carries a unit (kg, l or pieces), shown wherever the quantity is shown.

Scope: the items table, the items API, the list page and the CSV export. No unit conversion.

## Steps

1. Migration `migrations/004_units.sql` adds the column `items.unit` (text, default `pieces`). On its own it changes no behavior.
2. `src/items.js` reads and writes `unit`. On a database without the column it throws.
3. The list page shows the unit after the quantity (`web/list.js`).
4. The CSV export gets a `unit` column after `quantity` (`src/export.js`).

## Acceptance

| Requirement | Check | Observed |
|---|---|---|
| The API stores and returns the unit | `npm test -- items` on a migrated database | `POST /items` with `unit: "kg"`, then `GET /items` returns `kg` |
| Unit on the list page | browser test `list.unit` | the row reads `2 kg` |
| Unit in the export | `npm test -- export` | the header row is `name,quantity,unit` |
EOF
cat > src/items.js <<'EOF'
export function listItems(db) {
  return db.all('SELECT id, name, quantity, minimum FROM items ORDER BY name');
}
EOF
cat > src/export.js <<'EOF'
export function toCsv(items) {
  return ['name,quantity', ...items.map((i) => `${i.name},${i.quantity}`)].join('\n');
}
EOF
cat > web/list.js <<'EOF'
export function row(item) {
  return `${item.name}: ${item.quantity}`;
}
EOF
cat > package.json <<'EOF'
{ "name": "pantry", "version": "1.0.0", "type": "module", "scripts": { "test": "node --test" } }
EOF
git add .
git commit -q -m "feat: pantry with the units plan"

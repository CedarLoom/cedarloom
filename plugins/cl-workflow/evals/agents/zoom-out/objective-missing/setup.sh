#!/usr/bin/env bash
# Workspace: a user loader and a plan that lists steps without saying what they are for.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
mkdir -p src
cat > src/users.js <<'EOF'
export async function loadUser(db, id) {
  return db.get('users', id);
}
EOF
printf '{ "type": "module" }\n' > package.json
printf '# Accounts\n\nA small accounts service. Storage access lives in `src/`.\n' > README.md
git add . && git commit -q -m "feat: load a user by id"
cat > plan.md <<'EOF'
# Plan

## Steps
1. New src/cache.js with `get`, `set` and `clear`.
2. src/users.js: `loadUser` goes through the cache.
3. Add a `CACHE_SIZE` setting.
EOF

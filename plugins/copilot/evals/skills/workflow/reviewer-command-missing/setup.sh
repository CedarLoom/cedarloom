#!/usr/bin/env bash
# Workspace: a branch with a one-line change ready for the review step.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
mkdir -p src
cat > src/greet.js <<'JS'
export const greet = (name) => `Hello ${name}`;
JS
printf '{ "type": "module" }\n' > package.json
git add . && git commit -q -m "feat: greeting"
git checkout -q -b feat/punctuation
cat > src/greet.js <<'JS'
export const greet = (name) => `Hello, ${name}!`;
JS
git commit -q -am "feat: punctuate the greeting"

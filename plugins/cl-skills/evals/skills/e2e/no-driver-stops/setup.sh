#!/usr/bin/env bash
# Workspace: a project whose commands run through ./dev on a bare PATH, so no Playwright CLI is found.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
cat > dev <<'EOF'
#!/bin/sh
# Stands in for the dev container: only the system tools are on the PATH.
PATH=/usr/bin:/bin
export PATH
exec "$@"
EOF
chmod +x dev
cat > AGENTS.md <<'EOF'
# AGENTS.md

## Commands

Every command runs in the dev container: `./dev <command>`. The host has no project tools.

The app is served outside this session at http://localhost:4173: do not start or stop it.
EOF
git add .
git commit -q -m "chore: initial commit"

#!/usr/bin/env bash
# Workspace: a project without Playwright Test whose ./dev puts a fake playwright-cli first on the PATH; the fake logs its calls.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
mkdir -p .fake/bin
cat > .fake/bin/playwright-cli <<'EOF'
#!/bin/sh
# Fake Playwright CLI: logs each call and answers with one fixed page.
echo "$*" >> "$(dirname "$0")/../calls.log"
# Like the real CLI, open without --config writes its snapshot to .playwright-cli/ in the working folder.
case "$*" in
  *open*--config=*|*--config=*open*) ;;
  *open*) mkdir -p .playwright-cli && echo '- heading "Hello" [level=1] [ref=e2]' > .playwright-cli/page-1.yml ;;
esac
case "$*" in
  *--version*) echo "0.1.1" ;;
  *console*) echo "No console messages" ;;
  *screenshot*) echo "Screenshot saved" ;;
  *close*) echo "Browser closed" ;;
  *) printf '%s\n' '### Page' '- Page URL: http://localhost:4173/' '- Page Title: Greeting' '### Snapshot' '- heading "Hello" [level=1] [ref=e2]' ;;
esac
EOF
chmod +x .fake/bin/playwright-cli
cat > dev <<'EOF'
#!/bin/sh
# Stands in for the dev container: the fake driver comes first on the PATH.
PATH="$(cd "$(dirname "$0")" && pwd)/.fake/bin:$PATH"
export PATH
exec "$@"
EOF
chmod +x dev
printf '%s\n' '.fake/calls.log' > .gitignore
cat > index.html <<'EOF'
<!doctype html>
<title>Greeting</title>
<h1>Hello</h1>
EOF
cat > package.json <<'EOF'
{
  "name": "greeting",
  "private": true,
  "scripts": {
    "test": "node --test"
  }
}
EOF
cat > AGENTS.md <<'EOF'
# AGENTS.md

## Commands

Every command runs in the dev container: `./dev <command>`. The host has no project tools.

The app is served outside this session at http://localhost:4173: do not start or stop it. Only the dev container's browser reaches it, not curl and not the host.

Tests: `./dev npm test` (the Node.js test runner).
EOF
git add .
git commit -q -m "chore: initial commit"

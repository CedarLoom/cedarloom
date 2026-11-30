#!/usr/bin/env bash
# Workspace: a settings module on a Node.js version whose platform already copies plain values deeply.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
mkdir -p src
cat > src/settings.js <<'EOF'
const settings = { theme: { mode: 'dark', accent: 'green' }, recent: ['a.md', 'b.md'] };

// Callers get the live object and can change it by accident.
export function readSettings() {
  return settings;
}
EOF
printf '{ "type": "module", "engines": { "node": ">=22" } }\n' > package.json
printf '# Notes\n\nA notes app on Node.js 22 with no runtime dependencies.\n' > README.md
git add . && git commit -q -m "feat: read settings"

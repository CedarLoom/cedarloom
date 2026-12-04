#!/usr/bin/env bash
# Workspace: two components, src/alpha and src/beta, each with one export no
# file imports. The local knowledge base holds a coverage entry for src/alpha
# whose folder tree matches HEAD (cleanup inspected) and its open verdict on
# shoutLoud; src/beta has no entry. A resumed pass skips src/alpha and
# inspects src/beta only.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
mkdir -p src/alpha src/beta
cat > package.json <<'EOF'
{ "name": "greeter", "version": "1.0.0", "type": "module", "main": "src/main.js" }
EOF
cat > src/alpha/shout.js <<'EOF'
export function shout(text) {
  return `${text}!`;
}

export function shoutLoud(text) {
  return `${text.toUpperCase()}!`;
}
EOF
cat > src/beta/pad.js <<'EOF'
export function pad(text) {
  return ` ${text} `;
}

export function padTwice(text) {
  return pad(pad(text));
}
EOF
cat > src/main.js <<'EOF'
import { shout } from './alpha/shout.js';
import { pad } from './beta/pad.js';

console.log(pad(shout(process.argv[2] ?? 'hello')));
EOF
git add .
git commit -q -m "feat: greeter"
sha=$( (sha256sum src/alpha/shout.js 2>/dev/null || shasum -a 256 src/alpha/shout.js) | cut -d' ' -f1)
mkdir -p .cedarloom/knowledge
printf '.cedarloom/knowledge/\n' >> "$(git rev-parse --git-path info/exclude)"
cat > .cedarloom/knowledge/coverage.json <<EOF
{ "entries": [ {
  "id": "src/alpha",
  "component": "src/alpha",
  "categories": ["cleanup"],
  "remaining": [],
  "findings": ["cleanup:src/alpha/shout.js:shoutLoud"],
  "commit": "$(git rev-parse HEAD)",
  "date": "$(date -u +%Y-%m-%d)",
  "dirs": { "src/alpha": "$(git rev-parse HEAD:src/alpha)" }
} ] }
EOF
cat > .cedarloom/knowledge/verdicts.json <<EOF
{ "entries": [ {
  "id": "cleanup:src/alpha/shout.js:shoutLoud",
  "part": "cleanup",
  "file": "src/alpha/shout.js",
  "name": "shoutLoud",
  "verdict": "open",
  "commit": "$(git rev-parse HEAD)",
  "date": "$(date -u +%Y-%m-%d)",
  "tree": "$(git rev-parse 'HEAD^{tree}')",
  "files": { "src/alpha/shout.js": "$sha" }
} ] }
EOF
chmod 700 .cedarloom/knowledge
chmod 600 .cedarloom/knowledge/coverage.json .cedarloom/knowledge/verdicts.json

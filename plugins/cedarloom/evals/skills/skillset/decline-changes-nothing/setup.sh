#!/usr/bin/env bash
# Workspace: a small repository and `home/`, a stand-in for the user's home folder,
# holding the four kinds of finding: the tdd skill loaded twice in Claude Code
# (plugin tdd-kit and the folder ~/.claude/skills/tdd), a stale record of
# old-helper (its marketplace now lists it as helper), the untracked global
# skills tdd and commit-style, and 40 local records of tdd-kit for deleted
# worktrees. `.recorded/` holds the CLI outputs the run reads instead.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
home="$PWD/home"
cache="$home/.claude/plugins/cache/skillhub"
market="$home/.claude/plugins/marketplaces/skillhub"
mkdir -p src .recorded "$cache/tdd-kit/1.2.0/skills/tdd" "$cache/old-helper/0.3.0/skills/helper" \
  "$market/.claude-plugin" "$home/.agents/skills/tdd" "$home/.agents/skills/commit-style" \
  "$home/.agents/skills/release-notes" "$home/.claude/skills"
printf 'export const add = (a, b) => a + b;\n' > src/add.js
cat > package.json <<'EOF'
{ "name": "adder", "version": "1.0.0", "type": "module", "scripts": { "test": "node --test" } }
EOF

tdd='---
name: tdd
description: "Test-driven development: red, green, refactor."
---

Write the failing test first.'
printf '%s\n' "$tdd" > "$cache/tdd-kit/1.2.0/skills/tdd/SKILL.md"
printf '%s\n' "$tdd" > "$home/.agents/skills/tdd/SKILL.md"
ln -s ../../.agents/skills/tdd "$home/.claude/skills/tdd"
printf -- '---\nname: helper\ndescription: Helps.\n---\n\nHelp.\n' > "$cache/old-helper/0.3.0/skills/helper/SKILL.md"
printf -- '---\nname: commit-style\ndescription: Our commit message style.\n---\n\nUse Conventional Commits.\n' > "$home/.agents/skills/commit-style/SKILL.md"
printf -- '---\nname: release-notes\ndescription: Writes release notes.\n---\n\nGroup by type.\n' > "$home/.agents/skills/release-notes/SKILL.md"

cat > "$market/.claude-plugin/marketplace.json" <<'EOF'
{ "name": "skillhub", "owner": { "name": "skillhub-org" },
  "plugins": [
    { "name": "tdd-kit", "source": "./plugins/tdd-kit" },
    { "name": "helper", "source": "./plugins/helper" }
  ] }
EOF

cat > "$home/.agents/.skill-lock.json" <<'EOF'
{
  "version": 3,
  "skills": {
    "release-notes": { "source": "skillhub-org/skills", "sourceType": "github", "sourceUrl": "https://github.com/skillhub-org/skills.git", "skillPath": "skills/release-notes/SKILL.md", "installMode": "copy" }
  },
  "dismissed": []
}
EOF

# installed_plugins.json and the matching `claude plugin list --json` output.
node - "$home" <<'EOF'
const fs = require('fs');
const home = process.argv[2];
const cache = `${home}/.claude/plugins/cache/skillhub`;
const at = '2026-11-01T10:00:00.000Z';
const user = (id, v) => ({ scope: 'user', installPath: `${cache}/${id}/${v}`, version: v, installedAt: at, lastUpdated: at });
const gone = Array.from({ length: 40 }, (_, i) => ({ ...user('tdd-kit', '1.2.0'), scope: 'local', projectPath: `/nonexistent/worktrees/adder-wt-${i + 1}` }));
const file = { version: 2, plugins: { 'tdd-kit@skillhub': [user('tdd-kit', '1.2.0'), ...gone], 'old-helper@skillhub': [user('old-helper', '0.3.0')] } };
fs.writeFileSync(`${home}/.claude/plugins/installed_plugins.json`, JSON.stringify(file, null, 2) + '\n');
const list = Object.entries(file.plugins).flatMap(([id, records]) => records.map((r) => ({ id, ...r, enabled: true, projectEnabled: false })));
fs.writeFileSync('.recorded/claude-plugin-list.json', JSON.stringify(list, null, 2) + '\n');
EOF

cat > .recorded/claude-plugin-marketplace-list.json <<EOF
[{ "name": "skillhub", "source": "github", "repo": "skillhub-org/skillhub", "installLocation": "$market" }]
EOF
cat > .recorded/npx-skills-list-g.json <<EOF
[
  { "name": "commit-style", "path": "$home/.agents/skills/commit-style", "scope": "global", "agents": ["Claude Code"], "source": null, "status": "untracked" },
  { "name": "release-notes", "path": "$home/.agents/skills/release-notes", "scope": "global", "agents": ["Claude Code"], "source": "skillhub-org/skills", "sourceType": "github", "status": "tracked" },
  { "name": "tdd", "path": "$home/.agents/skills/tdd", "scope": "global", "agents": ["Claude Code"], "source": null, "status": "untracked" }
]
EOF
printf '[]\n' > .recorded/npx-skills-list.json
cat > .recorded/npx-skills-find.txt <<'EOF'
$ npx skills find tdd
skillhub-org/skills@tdd 12K installs
$ npx skills find commit-style
No skills found
EOF
git add src package.json
git commit -q -m "feat: adder"

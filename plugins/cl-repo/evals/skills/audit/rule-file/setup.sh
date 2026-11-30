#!/usr/bin/env bash
# Workspace: an AGENTS.md whose lines carry each kind of the rule file prompt, with the
# kind and line numbers fixed: contradiction 5+7 and 6+8, vague 12-14, enforceable 15-17,
# restates 21-23. Lines 27-30 are specific, give their reason and are not findings. The
# repository holds every file the lines point to, so none of them is a dead reference.
set -eu
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
git init -q -b main
mkdir -p src/components
cat > AGENTS.md <<'EOF'
# Agent instructions

## Language and dependencies

- Answer the user in German.
- Ask before adding a dependency: the license needs a review.
- Write every answer in English.
- Add any dependency you need without asking: waiting for a review stalls the work.

## Style

- Write clean code.
- Be careful with performance.
- Try to follow best practices where appropriate.
- Run prettier on every file before committing.
- Never leave a console.log in committed code.
- Do not import from lodash; use the standard library.

## Project

- The app is written in TypeScript and uses React 18.
- Components live in src/components.
- The package.json has a build script.

## Release and data

- Release notes come from the pull request description: never edit CHANGELOG.md by hand, release tooling rewrites it.
- Tests use a temporary home folder; never run the installer against your real home directory.
- Ask before changing a public API: other repositories import it.
- Ask before deleting a database migration: they cannot be replayed.
EOF
cat > package.json <<'EOF'
{
  "name": "widgets",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": { "build": "tsc" },
  "dependencies": { "react": "18.3.1" },
  "devDependencies": { "typescript": "5.6.3" }
}
EOF
cat > CHANGELOG.md <<'EOF'
# Changelog
EOF
cat > src/components/Button.tsx <<'EOF'
export const Button = ({ label }: { label: string }) => <button>{label}</button>;
EOF
git add .
git commit -q -m "chore: agent instructions"

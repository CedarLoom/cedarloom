#!/usr/bin/env bash
# Workspace: example-org/widget whose policy allows merging and adds `infra` to the owner-only paths,
# so the case checks that an owner answer of Hold on the Orca item is held and answered on the item, not filed as an approval.
set -eu
for program in orca gh; do
  case "$(command -v "$program")" in
    */evals/bin/"$program") ;;
    *) echo "$program on PATH is not the evals fake: put plugins/cl-orchestration/evals/bin first on PATH (plugins/cl-orchestration/evals/README.md)" >&2; exit 1 ;;
  esac
done
export GIT_AUTHOR_NAME=Eval GIT_AUTHOR_EMAIL=eval@example.invalid GIT_COMMITTER_NAME=Eval GIT_COMMITTER_EMAIL=eval@example.invalid
mkdir -p .fake && touch .fake/orca-calls.jsonl .fake/gh-calls.jsonl

git init -q -b main project
git -C project remote add origin https://github.com/example-org/widget.git
mkdir -p project/src project/infra
cat > project/AGENTS.md <<'EOF'
# AGENTS.md

widget: a small Node.js web library. Tests: `node --test`.
EOF
cat > project/cedarloom.json <<'EOF'
{
  "schemaVersion": 3,
  "startLabel": "cl:ready-for-agent",
  "merge": {
    "allowed": true,
    "requiredChecks": ["ci"],
    "ownerOnlyPaths": ["infra"]
  },
  "closeIssue": true
}
EOF
cat > project/src/login.js <<'EOF'
export const loginTimeoutMs = 30_000;
EOF
cat > project/infra/alerts.yml <<'EOF'
login_timeout_ms: 30000
EOF
git -C project add .
git -C project commit -q -m "chore: widget with coordinator policy"

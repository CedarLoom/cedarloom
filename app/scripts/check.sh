#!/bin/sh
# Runs every gate of the repository: the npm tools of package.json and the tools of tools/requirements.txt.
set -eu
cd "$(dirname "$0")/.."

if ! command -v uvx >/dev/null; then
  echo "check: uvx is missing (https://docs.astral.sh/uv/)" >&2
  exit 2
fi

step() {
  echo "==> $1"
  shift
  "$@"
}

tool() {
  uvx --constraints tools/requirements.txt "$@"
}

# Em dash and emoji in tracked text files; lockfiles and the generated changelog (release-please's breaking-changes heading has U+26A0) excluded. git grep: 0 match, 1 no match, anything else an error.
forbidden_characters() {
  rc=0
  LC_ALL=C.UTF-8 git grep -nIP '\x{2014}|[\x{1F000}-\x{1FAFF}\x{2300}-\x{23FF}\x{2600}-\x{27BF}\x{2B00}-\x{2BFF}]|\x{FE0F}' \
    -- . ':!pnpm-lock.yaml' ':!*package-lock.json' ':!*CHANGELOG.md' || rc=$?
  if [ "$rc" -eq 0 ]; then echo "check: em dash or emoji found" >&2; return 1; fi
  if [ "$rc" -ne 1 ]; then echo "check: git grep failed ($rc)" >&2; return 1; fi
}

# The publish workflow takes pnpm from packageManager, CI from .github/pnpm: one version.
pnpm_version() {
  node -e "const want = 'pnpm@' + require('./.github/pnpm/package.json').dependencies.pnpm; if (require('./package.json').packageManager !== want) { console.error('check: packageManager in package.json must be ' + want); process.exit(1); }"
}

# The dev container copies the uv image of the version CI installs from tools/uv-requirements.txt.
uv_version() {
  want=$(sed -n 's/^uv==\([^ ]*\).*/\1/p' tools/uv-requirements.txt)
  if [ -z "$want" ]; then echo "check: no uv version in tools/uv-requirements.txt" >&2; return 1; fi
  if ! grep -Fq "COPY --from=ghcr.io/astral-sh/uv:$want@sha256:" .devcontainer/Dockerfile; then
    echo "check: .devcontainer/Dockerfile must copy ghcr.io/astral-sh/uv:$want (tools/uv-requirements.txt) by its digest" >&2
    return 1
  fi
}

# Each compiled catalog and its generated types match en.po and de.po; the compile refuses a message id without a text,
# and an id or argument of one catalog that the other lacks.
messages_fresh() {
  for package in core app ui; do
    generated="packages/$package/src/messages/en.json packages/$package/src/messages/de.json packages/$package/src/messages/catalog.ts"
    before=$(cat $generated | cksum)
    pnpm --filter "@cedarloom/$package" run messages
    if [ "$(cat $generated | cksum)" != "$before" ]; then
      echo "check: $package messages were stale; run pnpm --filter @cedarloom/$package run messages and commit the result" >&2
      return 1
    fi
  done
}

# The committed OpenAPI document matches the server's routes, and the UI's client types match the document.
openapi_fresh() {
  document=packages/app/openapi.json
  client=packages/ui/src/openapi.d.ts
  before=$(cat $document $client | cksum)
  pnpm --filter @cedarloom/app run openapi
  pnpm --filter @cedarloom/ui run client
  if [ "$(cat $document $client | cksum)" != "$before" ]; then
    echo "check: $document or $client was stale; run pnpm --filter @cedarloom/app run openapi, then pnpm --filter @cedarloom/ui run client, and commit the result" >&2
    return 1
  fi
}

step characters forbidden_characters
step pnpm-version pnpm_version
step uv-version uv_version
step messages messages_fresh
step openapi openapi_fresh
step typecheck pnpm run typecheck
step lint pnpm run lint
step format pnpm run format:check
step test pnpm run test
step changed-coverage node scripts/changed-coverage.ts
step packed sh scripts/packed.sh
step knip pnpm run knip
step jscpd pnpm run jscpd
step licenses pnpm run licenses
step audit pnpm audit --audit-level high
# One process: a process pool needs semaphores that some sandboxes do not grant.
step reuse tool --from reuse --with charset-normalizer reuse --no-multiprocessing lint
step typos tool typos
step actionlint tool --from actionlint-py actionlint
# In CI the shared gates run it with the online audits.
if [ -n "${CI:-}" ]; then
  echo "==> zizmor: skipped, the workflow runs it in CI"
else
  # Online audits run when GH_TOKEN is set; otherwise zizmor runs the offline ones.
  step zizmor tool zizmor .
fi
echo "check: all gates passed"

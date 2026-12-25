#!/bin/sh
# Runs every gate of the app: the npm tools of package.json and typos from tools/requirements.txt. The repository's
# check (.github/scripts/check.mjs) runs it as its app group, beside the checks every file gets: forbidden characters,
# the pnpm version, and in CI REUSE, actionlint and zizmor.
# Usage: check.sh [--changed [<test file>...]]
#   --changed  of the tests, only the given files, and no packed tarball: CI runs the rest.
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
  pnpm run api
  if [ "$(cat $document $client | cksum)" != "$before" ]; then
    echo "check: $document or $client was stale; run pnpm run api and commit the result" >&2
    return 1
  fi
}

# The committed schemas of the CLI's JSON contract match the app's readers (cli/README.md#json-contract).
contract_fresh() {
  before=$(cat ../cli/contract/*.schema.json | cksum)
  pnpm run contract
  if [ "$(cat ../cli/contract/*.schema.json | cksum)" != "$before" ]; then
    echo "check: a schema in cli/contract/ was stale; run pnpm run contract and commit the result" >&2
    return 1
  fi
}

step messages messages_fresh
step openapi openapi_fresh
step contract contract_fresh
step typecheck pnpm run typecheck
step lint pnpm run lint
step format pnpm run format:check
if [ "${1:-}" = --changed ]; then
  shift
  [ $# -eq 0 ] || step test pnpm exec vitest run "$@"
else
  step test pnpm run test
  step packed sh scripts/packed.sh
fi
step jscpd pnpm run jscpd
step licenses pnpm run licenses
step audit pnpm audit --audit-level high
step typos tool typos
echo "check: every gate that ran passed"

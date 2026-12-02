#!/usr/bin/env bash
# Release guards, run by CI so a release pull request cannot land into a release that fails to publish:
# - every public package (package.json without "private": true) is on npm: npm trusted publishing can only publish a
#   name that already exists, so a new name needs its first-setup steps (DOC) before a release can publish it;
# - no release-please "release-as" at or below the version it already released: release-please would propose that
#   version again. The release pull request itself (HEAD_REF release-please--*) carries it in the manifest, so it is skipped.
# Needs git, jq and npm; reads the registry anonymously.
set -euo pipefail
DOC=${DOC:?DOC names the release docs}
failed=0
while IFS= read -r file; do
  name=$(jq -r 'select(.private != true) | .name // empty' "$file")
  [ -n "$name" ] || continue
  if out=$(npm view "$name" name 2>&1); then continue; fi
  case "$out" in
    *E404*)
      echo "::error file=$file::$name is not on npm yet, so it has no trusted publisher and a release cannot publish it. First setup: $DOC"
      failed=1
      ;;
    *) printf 'npm view %s failed:\n%s\n' "$name" "$out" >&2; exit 1 ;;
  esac
done < <(git ls-files ':(glob)**/package.json')
if [ -f release-please-config.json ] && [[ "${HEAD_REF:-}" != release-please--* ]]; then
  while IFS=$'\t' read -r path want have; do
    if [ -n "$have" ] && [ "$(printf '%s\n' "$want" "$have" | sort -V | tail -n 1)" = "$have" ]; then
      echo "::error file=release-please-config.json::$path: release-as $want is released ($have); remove it"
      failed=1
    fi
  done < <(jq -r --slurpfile m .release-please-manifest.json \
    '.packages // {} | to_entries[] | select(.value["release-as"] != null) | [.key, .value["release-as"], ($m[0][.key] // "")] | @tsv' \
    release-please-config.json)
fi
exit "$failed"

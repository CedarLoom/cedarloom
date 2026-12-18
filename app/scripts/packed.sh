#!/bin/sh
# Packs app as it would be published, installs the tarball in an empty folder outside the workspace and checks it
# there: the bin runs with nothing on stderr, the packed manifest names no workspace or catalog version and no
# workspace package as a dependency, and the license files and the built UI are in place.
set -eu
cd "$(dirname "$0")/.."

expected=$(node -p "require('./packages/app/package.json').version")
# A template, since macOS mktemp -d alone ignores TMPDIR.
work=$(mktemp -d "${TMPDIR:-/tmp}/cedarloom-packed.XXXXXX")
trap 'rm -rf "$work"' EXIT

# The app's tarball holds the built UI, and its prepack refuses to pack without one.
pnpm --filter @cedarloom/ui run build
# The package's prepack script builds it, so a tarball never holds a stale dist.
pnpm --filter @cedarloom/app pack --pack-destination "$work"

# The third-party dependencies come from the npm registry, at the exact versions the tarball names.
cd "$work"
echo '{ "private": true }' >package.json
# Mirrors minimumReleaseAge in pnpm-workspace.yaml: no version published in the last 3 days.
before=$(node -p "new Date(Date.now() - 3 * 864e5).toISOString()")
npm install --ignore-scripts --no-audit --no-fund --before="$before" ./cedarloom-*.tgz
# The bin link without npx, so stderr holds the app's output alone and not npm's warnings.
found=$(./node_modules/.bin/cedarloom-app --version 2>stderr.txt) || {
  cat stderr.txt >&2
  exit 1
}
if [ "$found" != "$expected" ]; then
  echo "packed: cedarloom-app --version printed $found, expected $expected" >&2
  cat stderr.txt >&2
  exit 1
fi
# Loading the bundle on a supported Node.js prints no warning, such as one for an experimental API.
if [ -s stderr.txt ]; then
  echo "packed: cedarloom-app --version wrote to stderr:" >&2
  cat stderr.txt >&2
  exit 1
fi

installed=node_modules/@cedarloom/app
if grep -E 'workspace:|catalog:' "$installed/package.json" >&2; then
  echo "packed: the package.json of @cedarloom/app holds a workspace or catalog version" >&2
  exit 1
fi
workspace=$(node -p "Object.keys(require('./$installed/package.json').dependencies).filter((name) => name.startsWith('@cedarloom/')).join(' ')")
if [ -n "$workspace" ]; then
  echo "packed: @cedarloom/app depends on $workspace, which its bundle holds" >&2
  exit 1
fi
if [ ! -f "$installed/LICENSE" ]; then
  echo "packed: @cedarloom/app has no LICENSE" >&2
  exit 1
fi
for file in dist/ui/index.html dist/ui/THIRD-PARTY-LICENSES.md dist/OFL.txt; do
  if [ ! -f "node_modules/@cedarloom/app/$file" ]; then
    echo "packed: @cedarloom/app has no $file" >&2
    exit 1
  fi
done
echo "packed: cedarloom-app runs from the packed tarball"

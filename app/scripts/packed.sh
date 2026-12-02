#!/bin/sh
# Packs cli and app as they would be published, installs the two tarballs in an empty folder outside the workspace and
# checks them there: the three bins run, the packed manifests name no workspace or catalog version and no workspace
# package as a dependency, and the license files and the built UI are in place.
# Usage: packed.sh [folder], which keeps the tarballs in that folder once every check passed.
set -eu
keep=
if [ "$#" -gt 0 ]; then
  mkdir -p "$1"
  keep=$(cd "$1" && pwd)
fi
cd "$(dirname "$0")/.."

expected=$(node -p "require('./packages/cli/package.json').version")
# A template, since macOS mktemp -d alone ignores TMPDIR.
work=$(mktemp -d "${TMPDIR:-/tmp}/cedarloom-packed.XXXXXX")
trap 'rm -rf "$work"' EXIT

# The app's tarball holds the built UI, and its prepack refuses to pack without one.
pnpm --filter @cedarloom/ui run build
for package in cli app; do
  # The package's prepack script builds it, so a tarball never holds a stale dist.
  pnpm --filter "@cedarloom/$package" pack --pack-destination "$work"
done

# The third-party dependencies come from the npm registry, at the exact versions the tarballs name.
cd "$work"
echo '{ "private": true }' >package.json
# Mirrors minimumReleaseAge in pnpm-workspace.yaml: no version published in the last 3 days.
before=$(node -p "new Date(Date.now() - 3 * 864e5).toISOString()")
npm install --ignore-scripts --no-audit --no-fund --before="$before" ./cedarloom-*.tgz
for bin in cedarloom cloom cedarloom-app; do
  found=$(npx --no-install "$bin" --version)
  if [ "$found" != "$expected" ]; then
    echo "packed: $bin --version printed $found, expected $expected" >&2
    exit 1
  fi
done

for package in cli app; do
  installed="node_modules/@cedarloom/$package"
  if grep -E 'workspace:|catalog:' "$installed/package.json" >&2; then
    echo "packed: the package.json of @cedarloom/$package holds a workspace or catalog version" >&2
    exit 1
  fi
  workspace=$(node -p "Object.keys(require('./$installed/package.json').dependencies).filter((name) => name.startsWith('@cedarloom/')).join(' ')")
  if [ -n "$workspace" ]; then
    echo "packed: @cedarloom/$package depends on $workspace, which its bundle holds" >&2
    exit 1
  fi
  if [ ! -f "$installed/LICENSE" ]; then
    echo "packed: @cedarloom/$package has no LICENSE" >&2
    exit 1
  fi
done
for file in dist/ui/index.html dist/ui/THIRD-PARTY-LICENSES.md dist/OFL.txt; do
  if [ ! -f "node_modules/@cedarloom/app/$file" ]; then
    echo "packed: @cedarloom/app has no $file" >&2
    exit 1
  fi
done

# Kept only once every check passed, so the folder never holds tarballs that failed one.
if [ -n "$keep" ]; then
  cp "$work"/cedarloom-*.tgz "$keep"
fi
echo "packed: cedarloom, cloom and cedarloom-app run from the packed tarballs"

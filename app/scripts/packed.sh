#!/bin/sh
# Packs app as it would be published, installs the tarball's dependencies in an empty folder outside the workspace and
# checks it there: the bin runs with nothing on stderr, the packed manifest names no workspace or catalog version and no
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

# The third-party dependencies at the versions and hashes of the workspace lockfile: deploy writes the app's own lockfile,
# and the frozen install fails when the packed package.json names other versions.
pnpm --filter @cedarloom/app deploy --prod "$work/locked"
cd "$work"
tar -xzf cedarloom-*.tgz
cp locked/pnpm-lock.yaml locked/pnpm-workspace.yaml package/
cd package
if grep -E 'workspace:|catalog:' package.json >&2; then
  echo "packed: the package.json of @cedarloom/app holds a workspace or catalog version" >&2
  exit 1
fi
workspace=$(node -p "Object.keys(require('./package.json').dependencies).filter((name) => name.startsWith('@cedarloom/')).join(' ')")
if [ -n "$workspace" ]; then
  echo "packed: @cedarloom/app depends on $workspace, which its bundle holds" >&2
  exit 1
fi
if [ ! -f LICENSE ]; then
  echo "packed: @cedarloom/app has no LICENSE" >&2
  exit 1
fi
for file in dist/ui/index.html dist/ui/THIRD-PARTY-LICENSES.md dist/OFL.txt; do
  if [ ! -f "$file" ]; then
    echo "packed: @cedarloom/app has no $file" >&2
    exit 1
  fi
done
# An install of the package reads no devDependencies, and the app's lockfile holds none.
node -e "const fs = require('node:fs'); const p = JSON.parse(fs.readFileSync('package.json', 'utf8')); delete p.devDependencies; fs.writeFileSync('package.json', JSON.stringify(p))"
pnpm install --frozen-lockfile --prod --ignore-scripts
bin=$(node -p "require('./package.json').bin['cedarloom-app']")
# The link an install makes, npm's on Windows too, starts the bin through this line.
if [ "$(head -n 1 "$bin")" != '#!/usr/bin/env node' ]; then
  echo "packed: $bin does not start with #!/usr/bin/env node" >&2
  exit 1
fi
found=$(node "$bin" --version 2>stderr.txt) || {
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
echo "packed: cedarloom-app runs from the packed tarball"

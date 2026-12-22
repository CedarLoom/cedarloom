// Prints <name>@<version> of a packed npm package as `npm publish` reads it, for the jobs npm and app-npm of release.yml, which compare
// it with the release before they publish. It reads the manifest with npm's own reader (pacote), which decides what is published. When
// publishConfig sets more than access it prints no name and exits 1: npm publish would take options from it that the job did not choose.
// The jobs fetch this file alone, so it imports nothing of the repository.
// Usage: node .github/scripts/packed-package.mjs <tarball>
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const npm = join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'npm/package.json');
const { name, version, publishConfig } = await createRequire(npm)('pacote').manifest(resolve(process.argv[2]), { fullMetadata: true, fullReadJson: true });
const refused = Object.keys(publishConfig ?? {}).filter((key) => key !== 'access');
if (refused.length) {
  console.error(`::error::publishConfig of the package sets ${JSON.stringify(refused)}; only access is allowed`);
  process.exit(1);
}
console.log(`${name}@${version}`);

// Fails on a link to a repository file or folder on GitHub (`github.com/CedarLoom/cedarloom/blob/` or `/tree/`) in a
// tracked file under site/docs. A page there links it by its relative path: the site build turns that into the
// reference page, or into a GitHub link at the build's ref (site/repo-links.ts).
// Usage: node .github/scripts/site-links.mjs
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// git grep: 0 match, 1 no match, anything else an error. GitHub reads the owner and repository without case.
const grep = spawnSync('/usr/bin/git', ['grep', '-niE', 'github\\.com/CedarLoom/cedarloom/(blob|tree)/', '--', 'site/docs'], { cwd: root, encoding: 'utf8' });
if (grep.status === 1) {
  console.log('site/docs: no links to repository files on GitHub');
  process.exit(0);
}
if (grep.status !== 0) {
  console.log(`::error::git grep failed: ${grep.error?.message ?? `exit ${grep.status}, ${grep.stderr}`}`);
  process.exit(1);
}
for (const line of grep.stdout.trim().split('\n')) console.log(`::error::${line}: link the repository path relative to the page instead`);
process.exit(1);

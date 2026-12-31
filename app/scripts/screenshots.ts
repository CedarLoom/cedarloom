// Adds the new pictures of a pull request's CI run, which a page links for the first time, from its artifacts `pictures-<shard>`. A picture
// the checkout has stays: the workflow Pictures brings a changed one in on main.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, globSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const runId = process.argv[2];
if (runId === undefined || !/^\d+$/.test(runId)) {
  console.error('Usage: pnpm run screenshots <run id>');
  process.exit(2);
}
const folder = mkdtempSync(join(tmpdir(), 'pictures-'));
try {
  execFileSync('gh', ['run', 'download', runId, '--pattern', 'pictures-*', '--dir', folder], { stdio: 'inherit' });
  for (const file of globSync('*/after/*.png', { cwd: folder })) {
    const picture = join('docs/screenshots', basename(file));
    if (existsSync(picture)) continue;
    copyFileSync(join(folder, file), picture);
    console.log(picture);
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}

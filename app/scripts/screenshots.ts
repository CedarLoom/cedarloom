// Takes a failed e2e run's new screenshots into place from its artifacts `e2e-screenshots-<shard>`: each `-actual.png` and
// each baseline Playwright wrote because it was missing. Refuses the pictures of a run of other code.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, globSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';

// Playwright writes `test-results/<spec>-<title>-<project>/<name>-actual.png`; the config sets no retries.
const ACTUAL = /test-results\/(?<spec>[^-/]+)-[^/]*-(?<project>[^-/]+)\/(?<name>[^/]+)-actual\.png$/;

/** The baseline a `-actual.png` replaces, by the snapshot paths of packages/ui/playwright.config.ts on CI's Linux runner. */
export function baselineOf(actual: string): string {
  const groups = ACTUAL.exec(actual)?.groups;
  if (groups === undefined) throw new Error(`screenshots: no baseline matches ${actual}`);
  const { spec, project, name } = groups;
  return project === 'showcase'
    ? `docs/screenshots/${name}.png`
    : `packages/ui/e2e/${spec}.spec.ts-snapshots/${name}-${project}-linux.png`;
}

// A baseline path; Playwright writes a missing one in place (updateSnapshots: 'missing') and attaches no -actual.png.
const BASELINE = /^(?:packages\/ui\/e2e\/[^/]+\.spec\.ts-snapshots|docs\/screenshots)\/[^/]+\.png$/;

/** Each artifact file (`<artifact>/<path from app/>`) that becomes a baseline, with that baseline: every `-actual.png`
 * and every baseline the checkout lacks. */
export function importsOf(files: string[], exists: (baseline: string) => boolean): [file: string, baseline: string][] {
  return files.flatMap((file): [string, string][] => {
    const path = file.slice(file.indexOf('/') + 1);
    if (path.startsWith('packages/ui/test-results/'))
      return path.endsWith('-actual.png') ? [[file, baselineOf(path)]] : [];
    return BASELINE.test(path) && !exists(path) ? [[file, path]] : [];
  });
}

/** The files under `cwd`'s repository, other than baselines, that differ between `commit` and the working tree. */
export function codeChangedSince(commit: string, cwd: string): string[] {
  const list = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).split('\0').filter(Boolean);
  return [
    ...list('diff', '--name-only', '--no-renames', '-z', commit),
    ...list('ls-files', '--others', '--exclude-standard', '--full-name', '-z', ':/'),
  ].filter((file) => !(file.startsWith('app/') && BASELINE.test(file.slice('app/'.length))));
}

if (import.meta.main) {
  const runId = process.argv[2];
  if (runId === undefined || !/^\d+$/.test(runId)) {
    console.error('Usage: pnpm run screenshots <run id>');
    process.exit(2);
  }
  const view = ['run', 'view', runId, '--json', 'headSha', '--jq', '.headSha'];
  const commit = execFileSync('gh', view, { encoding: 'utf8' }).trim();
  const [changed, ...more] = codeChangedSince(commit, process.cwd());
  if (changed !== undefined) {
    console.error(
      `Run ${runId} shows commit ${commit.slice(0, 10)}, and the code here differs from it in ${changed}${more.length > 0 ? ` and ${more.length} more` : ''}: commit and push the code, then take the pictures of the run that push starts.`,
    );
    process.exit(1);
  }
  const folder = mkdtempSync(join(tmpdir(), 'e2e-screenshots-'));
  try {
    // A pattern puts each artifact in a folder of its name.
    execFileSync('gh', ['run', 'download', runId, '--pattern', 'e2e-screenshots*', '--dir', folder], {
      stdio: 'inherit',
    });
    const files = globSync('*/**/*.png', { cwd: folder }).map((file) => file.replaceAll(sep, '/'));
    // Every file maps before any is written, so a refusal leaves the baselines untouched.
    const copies = importsOf(files, existsSync);
    if (copies.length === 0) throw new Error(`screenshots: the artifacts of run ${runId} hold no new screenshot`);
    for (const [file, baseline] of copies) {
      mkdirSync(dirname(baseline), { recursive: true });
      copyFileSync(join(folder, file), baseline);
      console.log(baseline);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

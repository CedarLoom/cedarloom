// Takes a failed e2e run's new screenshots into place from its artifacts `e2e-screenshots-<shard>`: each `-actual.png` and
// each baseline Playwright wrote because it was missing. Refuses the pictures of a run of other code. With --red-ci it is the watcher's
// command before the agent (docs/watcher/follow-ups.md#before-the-agent): run in the root of the pull request's worktree with the red
// checks as JSON on stdin, it takes the pictures only where nothing else failed.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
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

export interface RedCi {
  repo: string;
  failed: string[];
  failedLeftOut?: number;
  runs: { id: number; name: string }[];
}

/** The one run of `input` whose e2e shards alone failed, with those shards; throws where another check is red. `check` only sums up. */
export function redShards({ failed, failedLeftOut, runs }: RedCi): { runId: string; shards: string[] } {
  const shards = failed.flatMap((name) => /^app-e2e \((\d+)\)$/.exec(name)?.[1] ?? []);
  const other = failed.filter((name) => name !== 'check' && !/^app-e2e \(\d+\)$/.test(name));
  if (other.length > 0 || failedLeftOut !== undefined) throw new Error(`other checks failed: ${other.join(', ')}`);
  const [run, ...more] = runs;
  if (shards.length === 0 || run === undefined || more.length > 0)
    throw new Error('not one failed run with a red app-e2e shard');
  return { runId: String(run.id), shards };
}

// A failed picture comparison, as the first line of each error in Playwright's error-context.md.
const PICTURE = /^(?:Error: )?expect\([^)]*\)\.toHaveScreenshot\([^)]*\) failed/;

/** Whether each error of a failed test's error-context.md is a picture that changed; one that never held still is none. */
export function onlyPictures(context: string): boolean {
  const details = context.split('\n# Error details\n')[1]?.split(/\n# (?:Page snapshot|Test source)\n/)[0] ?? '';
  const errors = [...details.matchAll(/^```\n(?<error>[^]*?)\n```$/gm)].map((match) => match.groups?.['error'] ?? '');
  return errors.length > 0 && errors.every((error) => PICTURE.test(error) && !/^\s*Timeout:/m.test(error));
}

/** Throws unless each failed shard's artifact holds a new picture and no test in it failed for another reason. */
function refuseOtherFailures(folder: string, shards: string[], copies: [file: string, baseline: string][]) {
  for (const shard of shards) {
    const artifact = `e2e-screenshots-${shard}`;
    if (!copies.some(([file]) => file.startsWith(`${artifact}/`)))
      throw new Error(`app-e2e (${shard}) failed with no new screenshot`);
    for (const file of globSync(`${artifact}/packages/ui/test-results/*/error-context.md`, { cwd: folder }))
      if (!onlyPictures(readFileSync(join(folder, file), 'utf8')))
        throw new Error(`a test failed for more than its picture: ${dirname(file)}`);
  }
}

/** Copies each file of `folder` over its baseline. */
function copyInPlace(folder: string, copies: [file: string, baseline: string][]) {
  const root = realpathSync('.');
  for (const [file, baseline] of copies) {
    mkdirSync(dirname(baseline), { recursive: true });
    // A folder or file the branch made a link would put the picture outside the checkout.
    if (realpathSync(dirname(baseline)) !== join(root, dirname(baseline)))
      throw new Error(`screenshots: ${dirname(baseline)} is a link`);
    rmSync(baseline, { force: true });
    copyFileSync(join(folder, file), baseline);
    console.log(baseline);
  }
}

if (import.meta.main) {
  const redCi = process.argv[2] === '--red-ci';
  let runId = process.argv[2];
  let shards: string[] = [];
  if (redCi) {
    // The watcher hands the last line to the agent: the reason, not a stack.
    process.on('uncaughtException', (error) => {
      console.error(error.message);
      process.exit(1);
    });
    const input: RedCi = JSON.parse(readFileSync(0, 'utf8'));
    ({ runId, shards } = redShards(input));
    process.env['GH_REPO'] = input.repo;
    process.chdir('app');
  }
  if (runId === undefined || !/^\d+$/.test(runId)) {
    console.error(
      'Usage: pnpm run screenshots <run id>, or node app/scripts/screenshots.ts --red-ci with the red checks on stdin',
    );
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
    if (redCi) refuseOtherFailures(folder, shards, copies);
    copyInPlace(folder, copies);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

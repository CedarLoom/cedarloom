// Takes a failed e2e run's new screenshots into place from its artifacts `e2e-screenshots-<shard>` and, on the release pull
// request or a UI change, `e2e-screenshots-firefox-<shard>`: each `-actual.png` and each baseline Playwright wrote because it was missing.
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

if (import.meta.main) {
  const runId = process.argv[2];
  if (runId === undefined || !/^\d+$/.test(runId)) {
    console.error('Usage: pnpm run screenshots <run id>');
    process.exit(2);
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

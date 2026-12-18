// Takes a failed e2e run's new screenshots into place: the `-actual.png` files of its artifacts `e2e-screenshots` and,
// on the release pull request, `e2e-screenshots-firefox`.
import { execFileSync } from 'node:child_process';
import { copyFileSync, globSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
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
    const actuals = globSync('*/packages/ui/test-results/**/*-actual.png', { cwd: folder });
    if (actuals.length === 0) throw new Error(`screenshots: the artifact of run ${runId} holds no -actual.png`);
    // Every file maps before any is written, so a refusal leaves the baselines untouched.
    const copies = actuals.map((actual) => [join(folder, actual), baselineOf(actual.replaceAll(sep, '/'))] as const);
    for (const [actual, baseline] of copies) {
      mkdirSync(dirname(baseline), { recursive: true });
      copyFileSync(actual, baseline);
      console.log(baseline);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

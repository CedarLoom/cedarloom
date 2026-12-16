import { z } from 'zod';
import type { Refusal } from './finding.ts';

const CLI_MIN = '0.41.0';
const CLI_BELOW = '0.42.0';

/**
 * The CedarLoom CLI version range the parsers in `cedarloom.ts` read: `min` inclusive, `below` exclusive.
 * Keep in step with the command schemas in `cedarloom.ts`.
 */
export const CLI_COMPAT = {
  min: CLI_MIN,
  below: CLI_BELOW,
  range: `>=${CLI_MIN} <${CLI_BELOW}`,
} as const;

/** Where the CedarLoom organization lives on GitHub. */
export const APP_ORG_URL = 'https://github.com/CedarLoom';

/** Where CedarLoom/app lives on GitHub. */
export const APP_REPO_URL = `${APP_ORG_URL}/app`;

/** Where newer releases of cedarloom-app live. */
export const APP_RELEASES_URL = `${APP_REPO_URL}/releases`;

/** Where to report a parse failure when both the app and the CLI are in range. */
export const APP_ISSUES_URL = `${APP_REPO_URL}/issues`;

interface Semver {
  major: number;
  minor: number;
  patch: number;
  prerelease: readonly string[];
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const DIGITS = /^\d+$/;

const parseSemver = (version: string): Semver | null => {
  const match = SEMVER.exec(version.trim());
  if (match === null) return null;
  const [, major, minor, patch, pre] = match;
  return {
    major: Number(major),
    minor: Number(minor),
    patch: Number(patch),
    prerelease: pre === undefined ? [] : pre.split('.'),
  };
};

const compareOrdered = (left: number | string, right: number | string): -1 | 0 | 1 => {
  if (left < right) return -1;
  return left > right ? 1 : 0;
};

const compareIdentifier = (left: string, right: string): -1 | 0 | 1 => {
  const leftNum = DIGITS.test(left);
  const rightNum = DIGITS.test(right);
  if (leftNum && rightNum) return compareOrdered(Number(left), Number(right));
  if (leftNum !== rightNum) return leftNum ? -1 : 1;
  return compareOrdered(left, right);
};

// SemVer 2.0.0 prerelease precedence: no prerelease sorts after any prerelease.
const comparePrerelease = (left: readonly string[], right: readonly string[]): -1 | 0 | 1 => {
  if (left.length === 0 && right.length === 0) return 0;
  if (left.length === 0) return 1;
  if (right.length === 0) return -1;
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const diff = compareIdentifier(left[index] ?? '', right[index] ?? '');
    if (diff !== 0) return diff;
  }
  return compareOrdered(left.length, right.length);
};

// SemVer 2.0.0 precedence: major, minor, patch, then prerelease.
const compareSemver = (left: Semver, right: Semver): -1 | 0 | 1 => {
  for (const diff of [
    compareOrdered(left.major, right.major),
    compareOrdered(left.minor, right.minor),
    compareOrdered(left.patch, right.patch),
  ]) {
    if (diff !== 0) return diff;
  }
  return comparePrerelease(left.prerelease, right.prerelease);
};

/** The first semantic version printed by a command's `--version`, or null. */
export const extractCliVersion = (stdout: string): string | null => {
  for (const token of stdout.split(/[\s(),;:]+/)) {
    const parsed = parseSemver(token);
    if (parsed !== null) {
      const pre = parsed.prerelease.length === 0 ? '' : `-${parsed.prerelease.join('.')}`;
      return `${parsed.major}.${parsed.minor}.${parsed.patch}${pre}`;
    }
  }
  return null;
};

/** The next minor release of cedarloom-app after `appVersion`, which reads a CLI above `CLI_COMPAT.below`. */
export const nextAppVersion = (appVersion: string): string | null => {
  const parsed = parseSemver(appVersion);
  return parsed === null ? null : `${parsed.major}.${parsed.minor + 1}.0`;
};

/** Compatibility of the installed `cedarloom` CLI with this app's parsers. */
const CliCompatStatus = z.enum(['ok', 'cli-too-old', 'app-too-old', 'missing', 'unknown']);

/** What the app found when comparing the installed `cedarloom` CLI with `CLI_COMPAT`. */
export const CliCompat = z.strictObject({
  status: CliCompatStatus,
  installed: z.string().nullable(),
  required: z.string(),
  minCli: z.string(),
  app: z.string(),
  neededApp: z.string().nullable(),
});
export type CliCompat = z.infer<typeof CliCompat>;

/** Compares `installed` (null when `cedarloom` is not installed) with `CLI_COMPAT`. */
export const cliCompat = (installed: string | null, app: string): CliCompat => {
  const base = { required: CLI_COMPAT.range, minCli: CLI_COMPAT.min, app };
  if (installed === null) return { status: 'missing', installed: null, ...base, neededApp: null };
  const normalized = installed.trim().replace(/^v/, '');
  const found = parseSemver(normalized);
  const min = parseSemver(CLI_COMPAT.min);
  const below = parseSemver(CLI_COMPAT.below);
  if (found === null || min === null || below === null) {
    return { status: 'unknown', installed: null, ...base, neededApp: null };
  }
  if (compareSemver(found, min) < 0) return { status: 'cli-too-old', installed: normalized, ...base, neededApp: null };
  if (compareSemver(found, below) >= 0) {
    return { status: 'app-too-old', installed: normalized, ...base, neededApp: nextAppVersion(app) };
  }
  return { status: 'ok', installed: normalized, ...base, neededApp: null };
};

/** The refusal for a CLI compatibility mismatch (`cli.too-old` or `app.too-old`), or null when compatible or absent. */
export const compatRefusal = (compat: CliCompat): Refusal | null => {
  if (compat.status === 'cli-too-old' && compat.installed !== null) {
    return {
      code: 'cli.too-old',
      params: { installed: compat.installed, required: compat.minCli, range: compat.required, app: compat.app },
    };
  }
  if (compat.status === 'app-too-old' && compat.installed !== null) {
    return {
      code: 'app.too-old',
      params: {
        installed: compat.installed,
        range: compat.required,
        app: compat.app,
        neededApp: compat.neededApp ?? compat.app,
      },
    };
  }
  return null;
};

/**
 * Classifies a `command.shape` refusal against `CLI_COMPAT`: a `cedarloom` CLI outside the range becomes `cli.too-old`
 * or `app.too-old` without a raw JSON path; one in range (or another program such as `gh`) stays `command.shape` with
 * `app` named.
 */
export const classifyShapeRefusal = (refusal: Refusal, app: string): Refusal => {
  if (refusal.code !== 'command.shape') return refusal;
  const program = refusal.params['program'];
  const version = refusal.params['version'];
  if (program === 'cedarloom' && typeof version === 'string' && version !== '') {
    const checked = cliCompat(version, app);
    const mismatch = compatRefusal(checked);
    if (mismatch !== null) return mismatch;
    if (checked.status === 'unknown') return { ...refusal, params: { ...refusal.params, version: null, app } };
  }
  return { ...refusal, params: { ...refusal.params, app } };
};

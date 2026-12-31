import { z } from 'zod';
import type { Refusal } from './finding.ts';

const APP_ORG_URL = 'https://github.com/CedarLoom';

/** Where the app lives on GitHub: `app/` of CedarLoom/cedarloom, which releases it with the plugin and the CLI. */
export const APP_REPO_URL = `${APP_ORG_URL}/cedarloom`;

/** Where newer releases of cedarloom-app live: each release of CedarLoom/cedarloom holds the app at its version. */
export const APP_RELEASES_URL = `${APP_REPO_URL}/releases`;

interface Semver {
  major: number;
  minor: number;
  patch: number;
  prerelease: readonly string[];
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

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

/** `cedarloom capabilities --json`: the version of the plugin whose scripts print every document the app reads, and its active skills. */
export const Capabilities = z.object({ version: z.string(), skills: z.array(z.string()) });
export type Capabilities = z.infer<typeof Capabilities>;

/** The version `cedarloom capabilities --json` or `cedarloom --version` prints, which the compatibility check compares. */
export const PrintedVersion = Capabilities.pick({ version: true });
export type PrintedVersion = z.infer<typeof PrintedVersion>;

/** Whether the installed `cedarloom` is at this app's version: `missing` when not installed, `unknown` when unreadable. */
const CliCompatStatus = z.enum(['ok', 'mismatch', 'missing', 'unknown']);

/** What the app found when comparing the version the installed `cedarloom` prints with its own. */
export const CliCompat = z.strictObject({
  status: CliCompatStatus,
  version: z.string().nullable(),
  app: z.string(),
});
export type CliCompat = z.infer<typeof CliCompat>;

/** Compares the version `cedarloom capabilities --json` printed with the app's: the app reads the documents of its own version. */
export const cliCompat = (printed: PrintedVersion | 'missing' | 'unknown', app: string): CliCompat => {
  if (typeof printed === 'string') return { status: printed, version: null, app };
  const { version } = printed;
  return { status: extractCliVersion(version) === extractCliVersion(app) ? 'ok' : 'mismatch', version, app };
};

/** The refusal for a version mismatch (`cli.mismatch`), or null when the versions are equal or one is unknown. */
export const compatRefusal = (compat: CliCompat): Refusal | null =>
  compat.status === 'mismatch' ? { code: 'cli.mismatch', params: { version: compat.version, app: compat.app } } : null;

/**
 * Classifies a `command.shape` refusal of `cedarloom` by the version it carries: another version than the app's becomes
 * `cli.mismatch` without a raw JSON path; the same version stays `command.shape` with `app` named.
 */
export const classifyShapeRefusal = (refusal: Refusal, app: string): Refusal => {
  if (refusal.code !== 'command.shape') return refusal;
  const { version } = refusal.params;
  if (typeof version === 'string') {
    const mismatch = compatRefusal(cliCompat({ version }, app));
    if (mismatch !== null) return mismatch;
  }
  return { ...refusal, params: { ...refusal.params, app } };
};

/** What follows an update that left the app at another version than `cedarloom`: the app restarts itself at `version`, or it
 *  cannot, and names the bin it runs `from`. `step` starts that version by hand. */
export const AppRestart = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('restarting'),
    version: z.string(),
    step: z.string(),
    // The app that follows signs the page in with `token` once it shows `proof`, so the page never sends the token to a
    // program that took the port in between.
    token: z.string(),
    proof: z.string(),
  }),
  z.strictObject({ kind: z.literal('manual'), version: z.string(), from: z.string(), step: z.string() }),
]);
export type AppRestart = z.infer<typeof AppRestart>;

/** `cedarloom update`'s output, and the app's restart when the update left it at another version; null when none is due. */
export const CliUpdated = z.strictObject({ output: z.string(), restart: AppRestart.nullable() });
export type CliUpdated = z.infer<typeof CliUpdated>;

/** `cedarloom config migrate --dry-run --json`: what the rewrite would change, the copies it keeps of the old files, and what is refused that no rewrite mends. */
export const ConfigMigration = z.strictObject({
  changes: z.array(z.string()),
  backups: z.array(z.string()),
  refused: z.array(z.string()),
});
export type ConfigMigration = z.infer<typeof ConfigMigration>;

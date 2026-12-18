import { z } from 'zod';
import type { Refusal } from './finding.ts';

/**
 * The JSON contract of the `cedarloom` command (`capabilities --json`) the parsers in `cedarloom.ts` read: a command of the same
 * major and at least this minor fits. Keep in step with the command schemas in `cedarloom.ts`, and with `cedarloom.cli` in
 * packages/app/package.json, the first command version that prints this contract, which `cedarloom update` reads from npm.
 */
const CONTRACT = { major: 1, minor: 2 } as const;

const APP_ORG_URL = 'https://github.com/CedarLoom';

/** Where the app lives on GitHub: `app/` of CedarLoom/cedarloom, which releases it with the plugin and the CLI. */
export const APP_REPO_URL = `${APP_ORG_URL}/cedarloom`;

/** Where newer releases of cedarloom-app live: each release of CedarLoom/cedarloom holds the app at its version. */
export const APP_RELEASES_URL = `${APP_REPO_URL}/releases`;

/** Where to report a parse failure when the command's JSON contract fits the app. */
export const APP_ISSUES_URL = `${APP_REPO_URL}/issues`;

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

const Contract = z.object({ major: z.int().nonnegative(), minor: z.int().nonnegative() });
type Contract = z.infer<typeof Contract>;

/** `cedarloom capabilities --json`: the plugin version and the JSON contract it prints, the latter absent before the contract. */
export const Capabilities = z.object({ version: z.string(), contract: Contract.optional() });
export type Capabilities = z.infer<typeof Capabilities>;

/** A contract as `major.minor`, the form a `command.shape` refusal carries it in. */
export const contractName = (contract: Contract): string => `${contract.major}.${contract.minor}`;

const CONTRACT_NAME = /^(\d+)\.(\d+)$/;

/** Compatibility of the installed `cedarloom` command's JSON contract with this app's parsers. */
const CliCompatStatus = z.enum(['ok', 'cli-too-old', 'app-too-old', 'missing', 'unknown']);

/** What the app found when comparing the contract the installed `cedarloom` prints with `CONTRACT`. */
export const CliCompat = z.strictObject({
  status: CliCompatStatus,
  version: z.string().nullable(),
  contract: z.string().nullable(),
  required: z.string(),
  app: z.string(),
});
export type CliCompat = z.infer<typeof CliCompat>;

/**
 * Compares what `cedarloom capabilities --json` printed with `CONTRACT`: a command without a contract is too old; `missing`
 * when `cedarloom` is not installed, `unknown` when its answer is unreadable.
 */
export const cliCompat = (printed: Capabilities | 'missing' | 'unknown', app: string): CliCompat => {
  const base = { required: contractName(CONTRACT), app };
  if (typeof printed === 'string') return { status: printed, version: null, contract: null, ...base };
  const { version, contract } = printed;
  if (contract === undefined) return { status: 'cli-too-old', version, contract: null, ...base };
  const found = { version, contract: contractName(contract), ...base };
  if (contract.major > CONTRACT.major) return { status: 'app-too-old', ...found };
  const older = contract.major < CONTRACT.major || contract.minor < CONTRACT.minor;
  return { status: older ? 'cli-too-old' : 'ok', ...found };
};

/** The refusal for a contract mismatch (`cli.too-old` or `app.too-old`), or null when compatible or absent. */
export const compatRefusal = (compat: CliCompat): Refusal | null => {
  if (compat.status !== 'cli-too-old' && compat.status !== 'app-too-old') return null;
  const { version, contract, required, app } = compat;
  return {
    code: compat.status === 'cli-too-old' ? 'cli.too-old' : 'app.too-old',
    params: { version, contract, required, app },
  };
};

/**
 * Classifies a `command.shape` refusal by the contract it carries as `contract` (`major.minor`, null for none) when `cedarloom`
 * answered `capabilities --json`: a contract that does not fit becomes `cli.too-old` or `app.too-old` without a raw JSON path;
 * one that fits, or another program such as `gh`, stays `command.shape` with `app` named.
 */
export const classifyShapeRefusal = (refusal: Refusal, app: string): Refusal => {
  if (refusal.code !== 'command.shape') return refusal;
  const { contract, ...params } = refusal.params;
  const version = params['version'];
  if (typeof version === 'string' && (typeof contract === 'string' || contract === null)) {
    const match = contract === null ? null : CONTRACT_NAME.exec(contract);
    const printed =
      match === null ? { version } : { version, contract: { major: Number(match[1]), minor: Number(match[2]) } };
    const mismatch = compatRefusal(cliCompat(printed, app));
    if (mismatch !== null) return mismatch;
  }
  return { ...refusal, params: { ...params, app } };
};

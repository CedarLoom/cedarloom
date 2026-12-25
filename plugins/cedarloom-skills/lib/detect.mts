// Autodetects an active CedarLoom CLI installation on PATH without network or model calls.
// Checks PATH first (<1 ms), then runs `cedarloom capabilities --json` with a short timeout.
// Returns parsed capabilities when available, or null for standalone operation.
import { executable } from './git.mts';
import { crossSpawn } from './start.mts';

interface CedarLoomCapabilities {
  /** The installed plugin's version; absent where the output has none. */
  readonly version?: string;
  /** The names of the feature switches that are on. */
  readonly features: readonly string[];
  readonly [key: string]: unknown;
}

export interface DetectOptions {
  readonly pathEnv?: string | undefined;
  readonly cwd?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
  /** The feature switches the caller reads: one that the output does not set to true or false prints a line. */
  readonly reads?: readonly string[] | undefined;
}

const DEFAULT_TIMEOUT_MS = 2_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function warn(line: string): void {
  process.stderr.write(`cedarloom capabilities --json: ${line}\n`);
}

function parseObject(stdout: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(stdout);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// No contract number (`contract`) is required: each field these skills read is checked by itself, so a release of CedarLoom
// that changes one turns off only what needs that field.
function readCapabilities(parsed: Record<string, unknown>, reads: readonly string[]): CedarLoomCapabilities {
  const switches = isRecord(parsed['features']) ? parsed['features'] : {};
  for (const name of reads) {
    if (typeof switches[name] !== 'boolean') warn(`features.${name} is not true or false, so the CedarLoom ${name} feature is off`);
  }
  const version = parsed['version'];
  if (typeof version !== 'string' || version.trim() === '') delete parsed['version'];
  // The CLI prints each feature switch with its value; the capabilities name the ones that are on.
  return { ...parsed, features: Object.keys(switches).filter((name) => switches[name] === true) };
}

const TRACKER_CLIS = ['gh', 'glab', 'tea', 'fj', 'az', 'acli'] as const;

interface ModeResult {
  readonly mode: 'standalone' | 'cedarloom';
  readonly cedarloom: CedarLoomCapabilities | null;
  readonly trackers: Record<(typeof TRACKER_CLIS)[number], string | null>;
}

// Whether CedarLoom is active and which standalone tracker CLIs are on PATH.
export function detectMode(options: DetectOptions = {}): ModeResult {
  const pathEnv = options.pathEnv ?? (options.env !== undefined ? (options.env['PATH'] ?? '') : process.env['PATH']);
  const cedarloom = detectCedarLoom({ ...options, pathEnv });
  return {
    mode: cedarloom ? 'cedarloom' : 'standalone',
    cedarloom,
    trackers: Object.fromEntries(TRACKER_CLIS.map((name) => [name, executable(name, pathEnv) ?? null])) as ModeResult['trackers'],
  };
}

// Locate the `cedarloom` executable in absolute directories of PATH.
export function findCedarLoom(pathEnv: string | undefined = process.env['PATH']): string | undefined {
  return executable('cedarloom', pathEnv);
}

// Runs the CLI: its stdout, or null on a failure, a nonzero exit or a timeout; one that cannot be started here also prints why.
function runCedarLoom(bin: string, args: readonly string[], options: DetectOptions): string | null {
  const env = options.env ?? process.env;
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  try {
    const result = crossSpawn().spawnSync(bin, [...args], {
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      env,
      encoding: 'utf8',
      timeout,
      killSignal: 'SIGKILL',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    // A time limit is no fault to name; a CLI that did not start is.
    if (result.error && (result.error as NodeJS.ErrnoException).code !== 'ETIMEDOUT') throw result.error;
    return result.error || result.status !== 0 || typeof result.stdout !== 'string' ? null : result.stdout;
  } catch (e) {
    process.stderr.write(`${(e as Error).message}; running without CedarLoom\n`);
    return null;
  }
}

// Detect CedarLoom capabilities via `cedarloom capabilities --json`.
// Returns null if `cedarloom` is missing from PATH, exits non-zero or times out, and also for output that is no JSON object,
// after one line on stderr.
export function detectCedarLoom(options: DetectOptions = {}): CedarLoomCapabilities | null {
  const pathEnv = options.pathEnv ?? (options.env !== undefined ? options.env['PATH'] : process.env['PATH']);
  const bin = findCedarLoom(pathEnv);
  if (!bin) return null;

  const stdout = runCedarLoom(bin, ['capabilities', '--json'], options);
  if (stdout === null) return null;
  const parsed = parseObject(stdout);
  if (parsed === null) {
    warn('output refused (not a JSON object), running without CedarLoom');
    return null;
  }
  return readCapabilities(parsed, options.reads ?? []);
}

// The JSON object another `cedarloom` command prints, or null where it prints none.
export function cedarLoomJson(args: readonly string[], options: DetectOptions = {}): Record<string, unknown> | null {
  const bin = findCedarLoom(options.pathEnv ?? (options.env !== undefined ? options.env['PATH'] : process.env['PATH']));
  const stdout = bin ? runCedarLoom(bin, args, options) : null;
  return stdout === null ? null : parseObject(stdout);
}

// Whether detected capabilities report a given feature name.
export function hasFeature(capabilities: CedarLoomCapabilities | null, feature: string): boolean {
  return Boolean(capabilities?.features.includes(feature));
}

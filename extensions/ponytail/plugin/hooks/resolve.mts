// Resolves the pinned @dietrichgebert/ponytail package without copying its code into this repository.
import { createHash } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PONYTAIL_PACKAGE_NAME = '@dietrichgebert/ponytail';
export const PINNED_PONYTAIL_VERSION = '5.4.0';
export const ALLOWED_HOOKS = [
  'ponytail-activate.js',
  'ponytail-subagent.js',
  'ponytail-mode-tracker.js',
] as const;

// SHA-256 of each file of the pinned release that the hooks and the flows' skills read, require, spawn or copy; update with the version.
const RELEASE_SHA256: Readonly<Record<string, string>> = {
  'package.json': '51a36d713f417556a2bddd8352ae29f45e5c9c08fe6eb2f0e9acc2d73501c2df',
  'skills/ponytail/SKILL.md': '9badd22a32e19cb884e46dfa8d3aae82bb81dfa5484105b8b4f0262df823a509',
  'skills/ponytail-audit/SKILL.md': '2b3223a02c386d1263e1b08343cb8eb3a53e444cdafb1d79e26c8ec2a8fcad28',
  'skills/ponytail-review/SKILL.md': 'd8cd6b9566e0c92907a6fd9a503860a4e332548f4a2c078aba63ab213d5a89da',
  'hooks/ponytail-activate.js': 'f1a40822d33d7fe816f4607ecbc8dba15ed66cd75d7c1efa65defc65b8f306a6',
  'hooks/ponytail-subagent.js': 'e2cef430619aff95ca26379ef736e16766b26358b69828cc74bc8c78abc70860',
  'hooks/ponytail-mode-tracker.js': 'e0c8648e4f0ea58566e705282750f0195f1f4a9a5751edc48faf603d86c6069c',
  'hooks/ponytail-config.js': 'c4b3507e5b6b4a3e019f8533bd93710ea0c44bf4ffb116d3bb8718821e1b8a0f',
  'hooks/ponytail-instructions.js': '36521752b3444ef8daa823edaa996170e6af2cd45c82193644acb3a42f3395f4',
  'hooks/ponytail-runtime.js': 'ef9e59f28cc645b7f232081bb4bacdb88cef758674d187b1f4b77e706b2a6e0b',
  'hooks/ponytail-map.js': 'c876b087accb6655d04f7f48bda85d8304941d0ac0fb78c0c164eb9ec7d35e69',
  'hooks/ponytail-band-import.js': 'd03afe1075524594c32fbce905f17898071be271f7f070c17dde8808cc4b4768',
  'hooks/band/ledger.js': '1f17c6ddb2abf192299647051bd88a11dcb169eb0a50e90fa3f64cb91d392b49',
  'hooks/ponytail-statusline.sh': 'f1dbfa5997a5d4b5339619709053eff557ab16d71af75eb3041c3d3e3dca42ec',
  'hooks/ponytail-statusline.ps1': '6138f15bc7651ee7e5ced2a2a2280f5c810d58cad3e9f3252c628f4c923e48c9',
};

export type PonytailHook = (typeof ALLOWED_HOOKS)[number];

export interface ResolvePackageOptions {
  readonly startDir?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly warn?: (message: string) => void;
}

export interface ResolvedPonytailPackage {
  readonly root: string;
  readonly version: string;
}

const DEFAULT_START_DIR = dirname(dirname(fileURLToPath(import.meta.url)));

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseJson(raw: string): unknown {
  return JSON.parse(raw);
}

function absEnv(env: Readonly<Record<string, string | undefined>>, key: string): string | undefined {
  const value = env[key];
  return typeof value === 'string' && value.length > 0 && isAbsolute(value) ? value : undefined;
}

function readRegularFile(filePath: string): Buffer | null {
  // Fail closed on platforms without O_NOFOLLOW so symlinks are never followed.
  const noFollow = constants.O_NOFOLLOW;
  if (!noFollow) return null;
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | noFollow | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    if (!fstatSync(fd).isFile()) return null;
    return readFileSync(fd);
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

function readRegularJson(filePath: string): unknown {
  const content = readRegularFile(filePath);
  if (content === null) return null;
  try {
    return parseJson(content.toString('utf8'));
  } catch {
    return null;
  }
}

// The first path that keeps a folder from being the release, or null.
function changedReleaseFile(root: string): string | null {
  for (const [file, sha256] of Object.entries(RELEASE_SHA256)) {
    // A symlink on the way would make the hooks' relative paths lead to files this check never read.
    const path = join(root, file);
    if (!existsSync(path) || realpathSync(path) !== path) return file;
    const content = readRegularFile(path);
    if (content === null || createHash('sha256').update(content).digest('hex') !== sha256) return file;
    // require('./name') loads a file without an extension before name.js.
    const shadow = file.replace(/\.js$/, '');
    if (shadow !== file && existsSync(join(root, shadow))) return shadow;
  }
  // The release has none of these, and one would change how Node.js reads the hooks.
  return ['hooks/package.json', 'hooks/band/package.json'].find((file) => existsSync(join(root, file))) ?? null;
}

export function isAllowedHook(value: string): value is PonytailHook {
  return (ALLOWED_HOOKS as readonly string[]).includes(value);
}

function matchPinnedRoot(candidateDir: string, warn: (message: string) => void): string | null {
  if (!isAbsolute(candidateDir)) return null;
  let realRoot: string;
  try {
    realRoot = realpathSync(candidateDir);
  } catch {
    return null;
  }
  const pkg = readRegularJson(join(realRoot, 'package.json'));
  if (!isRecord(pkg)) return null;
  if (pkg['name'] !== PONYTAIL_PACKAGE_NAME || pkg['version'] !== PINNED_PONYTAIL_VERSION) return null;
  const changed = changedReleaseFile(realRoot);
  if (changed === null) return realRoot;
  warn(`Skipping ${realRoot}: ${changed} differs from the ${PONYTAIL_PACKAGE_NAME} ${PINNED_PONYTAIL_VERSION} release.\n`);
  return null;
}

function walkNodeModules(startDir: string): string[] {
  const dirs: string[] = [];
  let cur = startDir;
  for (;;) {
    dirs.push(join(cur, 'node_modules', '@dietrichgebert', 'ponytail'));
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return dirs;
}

function nodePathCandidates(env: Readonly<Record<string, string | undefined>>): string[] {
  const raw = env['NODE_PATH'];
  if (typeof raw !== 'string' || raw.length === 0) return [];
  return raw
    .split(delimiter)
    .filter((entry) => entry.length > 0 && isAbsolute(entry))
    .map((entry) => join(entry, '@dietrichgebert', 'ponytail'));
}

function extractInstallPath(entry: unknown): string | null {
  if (!isRecord(entry)) return null;
  const installPath = entry['installPath'];
  return typeof installPath === 'string' && installPath.length > 0 && isAbsolute(installPath) ? installPath : null;
}

function hostCacheCandidates(env: Readonly<Record<string, string | undefined>>): string[] {
  const home = absEnv(env, 'HOME') ?? homedir();
  const configDir = absEnv(env, 'CLAUDE_CONFIG_DIR') ?? join(home, '.claude');
  const pluginsDir = absEnv(env, 'CLAUDE_CODE_PLUGIN_CACHE_DIR') ?? join(configDir, 'plugins');
  const parsed = readRegularJson(join(pluginsDir, 'installed_plugins.json'));
  if (!isRecord(parsed) || !isRecord(parsed['plugins'])) return [];
  const entries = parsed['plugins']['ponytail@ponytail'];
  if (!Array.isArray(entries)) return [];
  return entries.map(extractInstallPath).filter((item): item is string => item !== null);
}

function candidatePackageDirs(startDir: string, env: Readonly<Record<string, string | undefined>>): string[] {
  const explicit = absEnv(env, 'PONYTAIL_PACKAGE_DIR');
  return [
    ...(explicit ? [explicit] : []),
    ...walkNodeModules(startDir),
    ...nodePathCandidates(env),
    ...hostCacheCandidates(env),
  ];
}

export function resolvePonytailPackage(opts: ResolvePackageOptions = {}): ResolvedPonytailPackage | null {
  const env = opts.env ?? process.env;
  const startDir = opts.startDir ?? DEFAULT_START_DIR;
  const warn = opts.warn ?? ((message: string) => process.stderr.write(message));
  const seen = new Set<string>();
  for (const candidate of candidatePackageDirs(startDir, env)) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    const matched = matchPinnedRoot(candidate, warn);
    if (matched !== null) return { root: matched, version: PINNED_PONYTAIL_VERSION };
  }
  return null;
}

/** The text of a skill of the pinned release, for the flows' workers; a skill the release does not pin, or no release, throws. */
export function pinnedSkill(name: string, opts: ResolvePackageOptions = {}): string {
  const file = `skills/${name}/SKILL.md`;
  if (!Object.hasOwn(RELEASE_SHA256, file)) throw new Error(`no pinned skill ${JSON.stringify(name)}`);
  const found = resolvePonytailPackage(opts);
  if (found === null) throw new Error(`${PONYTAIL_PACKAGE_NAME} ${PINNED_PONYTAIL_VERSION} was not found: install that version in a node_modules folder above the plugin, as in your home folder`);
  return readFileSync(join(found.root, file), 'utf8');
}

export function resolvePonytailHook(pkgRoot: string, hookName: PonytailHook): string {
  const realRoot = realpathSync(pkgRoot);
  const hooksDir = realpathSync(join(realRoot, 'hooks'));
  if (!hooksDir.startsWith(`${realRoot}${sep}`)) {
    throw new Error('ponytail hooks directory resolves outside the package root');
  }
  const candidate = join(hooksDir, hookName);
  const stat = lstatSync(candidate);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`ponytail hook ${hookName} must be a regular file`);
  }
  const realHook = realpathSync(candidate);
  if (!realHook.startsWith(`${hooksDir}${sep}`)) {
    throw new Error(`ponytail hook ${hookName} resolves outside hooks directory`);
  }
  return realHook;
}

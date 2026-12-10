// Whether Codex runs every CedarLoom hook: the plugin's hooks are on and trusted for its folder as it is now. Orca, T3 Code and Paseo
// start Codex without --dangerously-bypass-hook-trust, and Codex skips an untrusted hook and runs the tool call anyway, the GitHub
// guard's too: their start refuses a Codex worker unless this holds. `cedarloom config compare` runs this script for its hooks row.
// Usage: node codex-trust.mts: prints {"trusted": true|false|null, "fix": "..."} for CODEX_HOME, else ~/.codex.
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Host } from './hosts.mts';

const ID = 'cedarloom@cedarloom';
// trusted: null where the plugin or its hooks file is not read. fix: what to do, empty when trusted.
type Trust = { trusted: boolean | null; fix: string };

// A line without its comment; a # inside a quoted string stays.
const uncommented = (line: string) => line.replace(/("[^"]*"|'[^']*')|#.*/g, (_, quoted?: string) => quoted ?? '');

// The tables of a TOML file, each as its header text and its key = value lines.
// shortcut: reads only one-line `key = value` pairs, enough for Codex's plugin and hook tables; a value it misses reads as unset, so a
// trust written in another TOML form fails closed.
function tomlTables(text: string): Map<string, Record<string, string>> {
  const tables = new Map<string, Record<string, string>>();
  let at: Record<string, string> = {};
  // The quotes that close a multi-line string an earlier line opened: its lines are no keys or headers.
  let open: string | undefined;
  for (const line of text.split('\n').map((l) => l.trim())) {
    if (open !== undefined) {
      if (open === "'''" ? line.includes(open) : /(?<!\\)"""/.test(line)) open = undefined;
      continue;
    }
    if (line.startsWith('[')) {
      // A header this pattern misses, an array of tables among them, keeps the keys below it out of every table read.
      const header = /^\[((?:[^[\]"']|"[^"]*"|'[^']*')+)\]$/.exec(uncommented(line).trim())?.[1]?.trim();
      at = {};
      if (header !== undefined) tables.set(header, (at = tables.get(header) ?? at));
      continue;
    }
    // A bare or quoted key; a string value in double quotes, whichever quotes it had, so a string reads apart from a boolean; else the
    // value up to a comment.
    const pair = /^(?:"([\w-]+)"|'([\w-]+)'|([\w-]+))\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#\s]*))/.exec(line);
    if (pair) at[pair[1] ?? pair[2] ?? pair[3] ?? ''] = pair[6] ?? `"${pair[4] ?? pair[5] ?? ''}"`;
    // A multi-line string this line opens as a value or an array element and does not close; none in a comment.
    const code = uncommented(line);
    const multi = /[=[,]\s*("""|''')/.exec(code)?.[1];
    if (multi !== undefined && code.split(multi).length === 2) open = multi;
  }
  return tables;
}

// Codex's fingerprint of a plugin folder (plugin_fingerprint.rs in codex-rs/hooks): a plugin hook's trust holds while its
// trusted_content_hash equals it, so any change to the folder, a plugin update included, needs trust again. null where Codex cannot
// fingerprint the folder and skips the hooks.
function fingerprint(root: string): string | null {
  const hash = createHash('sha256').update('codex-plugin-bundle-v1');
  const length = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  try {
    const pending = [root];
    for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
      const name = Buffer.from(relative(root, path));
      if (path !== root && /^(__pycache__|\.venv)$|\.(pyc|egg-info)$/.test(basename(path))) continue;
      hash.update(length(name.length)).update(name);
      // Opened without following a link or waiting on a FIFO, so the entry hashed is the entry checked.
      const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const stat = fstatSync(fd);
        if (stat.isDirectory()) {
          hash.update('directory');
          pending.push(...readdirSync(path).sort((a, b) => Buffer.compare(Buffer.from(b), Buffer.from(a))).map((entry) => join(path, entry)));
        } else if (stat.isFile() && path !== root) {
          const bytes = readFileSync(fd);
          if (bytes.length !== stat.size) return null;
          hash.update('file').update(length(stat.size)).update(bytes);
        } else return null;
      } finally { closeSync(fd); }
    }
  } catch { return null; }
  return `sha256:${hash.digest('hex')}`;
}

// semver.org's pattern: core, prerelease, build metadata.
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
// Dot-separated identifiers: numeric below alphanumeric, numbers by value, the rest by ASCII, a longer list above its prefix.
// shortcut: equal numbers that differ only in leading zeros (build metadata) tie, where Rust's semver crate orders them; no CedarLoom
// release carries build metadata.
function identifiers(a: string[], b: string[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const [x, y] = [a[i], b[i]];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    const [nx, ny] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    const [vx, vy] = [x.replace(/^0+(?=\d)/, ''), y.replace(/^0+(?=\d)/, '')];
    const c = nx !== ny ? (nx ? -1 : 1) : nx ? vx.length - vy.length || order(vx, vy) : order(x, y);
    if (c) return c;
  }
  return 0;
}
// compare_plugin_versions in codex-rs: semver order where both names parse, a prerelease below its release, else byte order.
function compareVersions(a: string, b: string): number {
  const [x, y] = [SEMVER.exec(a), SEMVER.exec(b)];
  if (!x || !y) return order(a, b);
  return identifiers(x.slice(1, 4), y.slice(1, 4))
    || (x[4] === undefined ? (y[4] === undefined ? 0 : 1) : y[4] === undefined ? -1 : identifiers(x[4].split('.'), y[4].split('.')))
    || identifiers(x[5]?.split('.') ?? [], y[5]?.split('.') ?? []);
}

// The plugin folder Codex loads (active_plugin_version in codex-rs): of the folders with a valid version name, `local`, else the
// highest version.
function pluginFolder(codexHome: string): string | undefined {
  const cache = join(codexHome, 'plugins', 'cache', 'cedarloom', 'cedarloom');
  let versions: string[];
  try { versions = readdirSync(cache, { withFileTypes: true }).filter((e) => e.isDirectory() && /^[\w.+-]+$/.test(e.name) && !/^\.\.?$/.test(e.name)).map((e) => e.name); } catch { return undefined; }
  const version = versions.includes('local') ? 'local' : versions.sort(compareVersions).at(-1);
  return version === undefined ? undefined : join(cache, version);
}

// systemConfig: Codex's system config, whose features apply too.
export function codexHooks(codexHome: string, systemConfig = '/etc/codex/config.toml'): Trust {
  const folder = pluginFolder(codexHome);
  if (folder === undefined) return { trusted: null, fix: `install the cedarloom plugin in Codex (no plugin folder in ${codexHome})` };
  let hooks: Record<string, { hooks?: unknown[] }[]> = {};
  try {
    // Opened without following a link or waiting on a FIFO, as the fingerprint opens it.
    const fd = openSync(join(folder, 'hooks', 'codex.json'), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      if (fstatSync(fd).isFile()) hooks = (JSON.parse(readFileSync(fd, 'utf8')) as { hooks?: typeof hooks }).hooks ?? {};
    } finally { closeSync(fd); }
  } catch { /* not read */ }
  // Codex names a trusted plugin hook <plugin id>:<hooks file>:<event in snake case>:<group>:<hook>.
  const keys = Object.entries(hooks).flatMap(([event, groups]) => groups.flatMap((g, i) => (g.hooks ?? []).map((_, k) => `hooks.state."${ID}:hooks/codex.json:${event.replace(/(?<=.)([A-Z])/g, '_$1').toLowerCase()}:${i}:${k}"`)));
  if (!keys.length) return { trusted: null, fix: `hooks/codex.json not read in ${folder}: codex plugin remove ${ID} && codex plugin add ${ID}` };
  const configFile = join(codexHome, 'config.toml');
  let text = '';
  try { text = readFileSync(configFile, 'utf8'); } catch { /* no config: nothing trusted */ }
  let system = '';
  try { system = readFileSync(systemConfig, 'utf8'); } catch { /* none */ }
  // Codex's hooks or plugins feature off, in any table or profile, runs no plugin hook.
  // shortcut: matches the key in any table, so an unrelated key of that name and value refuses too.
  if (`${system}\n${text}`.split('\n').some((line) => /(^|[\s{,.])["']?(hooks|codex_hooks|plugins)["']?\s*=\s*false\b/.test(uncommented(line)))) {
    return { trusted: false, fix: `turn Codex's hooks and plugins features on: codex features enable hooks && codex features enable plugins, and remove any profile's false value from ${configFile}` };
  }
  const tables = tomlTables(text);
  if (tables.get(`plugins."${ID}"`)?.['enabled'] !== 'true') return { trusted: false, fix: `set enabled = true under [plugins."${ID}"] in ${configFile}` };
  const content = fingerprint(folder);
  // A hook without trusted_content_hash counts as untrusted, though Codex may still trust it from an older record: this fails closed.
  // Codex skips a state entry whose value has another type, so enabled must be absent or a bare true, the hashes strings.
  // shortcut: trusted_hash counts as any non-empty string, not against Codex's hash of the hook's TOML form, so a Codex update that
  // changes that form goes unseen; ask Codex (app-server hooks/list) if that misleads.
  const trusted = content !== null && keys.every((k) => {
    const state = tables.get(k) ?? {};
    return /^".+"$/.test(state['trusted_hash'] ?? '') && state['trusted_content_hash'] === `"${content}"` && [undefined, 'true'].includes(state['enabled']);
  });
  return trusted ? { trusted, fix: '' } : { trusted, fix: 'trust the CedarLoom hooks in Codex: /hooks' };
}

// Throws for a Codex worker while Codex would skip a CedarLoom hook; other hosts run their hooks without a trust step.
export function refuseUntrustedHooks(host: Host) {
  if (host !== 'codex') return;
  const { trusted, fix } = codexHooks(process.env['CODEX_HOME'] || join(homedir(), '.codex'));
  if (trusted !== true) throw new Error(`a Codex worker would run without the CedarLoom hooks, the GitHub guard among them: ${fix}`);
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) console.log(JSON.stringify(codexHooks(process.env['CODEX_HOME'] || join(homedir(), '.codex'))));

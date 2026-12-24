// Codex's plugin cache: plugins/cache/<marketplace>/<plugin> of its home folder holds one folder per version. Node built-ins only.
import { readdirSync } from 'node:fs';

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

// The version folders of a plugin's cache folder in the order Codex picks one (active_plugin_version in codex-rs): of the folders with
// a valid version name, `local`, then the highest version first. The first is the one Codex loads.
export function codexVersions(cache: string): string[] {
  let names: string[];
  try { names = readdirSync(cache, { withFileTypes: true }).filter((e) => e.isDirectory() && /^[\w.+-]+$/.test(e.name) && !/^\.\.?$/.test(e.name)).map((e) => e.name); } catch { return []; }
  return names.sort((a, b) => Number(b === 'local') - Number(a === 'local') || compareVersions(b, a));
}

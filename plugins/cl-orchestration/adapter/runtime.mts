// The command of a machine config's runtime (docs/runtime-adapters.md#choose-a-runtime), for the watcher and the coordinator.
// Usage: node runtime.mts <runtime> <subcommand> [arguments]: runs the runtime's adapter with its stdout, stderr and exit status.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CORE = { plain: fileURLToPath(new URL('plain.mts', import.meta.url)), terminal: fileURLToPath(new URL('terminal.mts', import.meta.url)) };
// The name of an adapter plugin cl-<name>@cedarloom, as the machine config loader accepts it.
const NAME = /^[a-z][a-z0-9-]*$/;

// Claude Code's list of installed plugins: in CLAUDE_CODE_PLUGIN_CACHE_DIR when set, else in the plugins folder of its config folder.
const installedList = () => join(process.env['CLAUDE_CODE_PLUGIN_CACHE_DIR'] || join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'plugins'), 'installed_plugins.json');

// The folder of the user-scope install of plugin (<name>@<marketplace>), read at each call: an update moves it.
export function pluginFolder(plugin: string): string | undefined {
  let list: { plugins?: Record<string, { scope?: string; installPath?: string }[]> };
  try { list = JSON.parse(readFileSync(installedList(), 'utf8')); } catch { return undefined; }
  return list.plugins?.[plugin]?.find((p) => p.scope === 'user')?.installPath;
}

// The program and its leading arguments: plain and terminal ship here, another name runs adapter/<name>.mts of its installed plugin, a
// .mts, .mjs or .js path runs with this Node.js, any other path as an executable. Throws when there is nothing to run.
export function command(runtime: string): [string, string[]] {
  if (runtime === 'plain' || runtime === 'terminal') return [process.execPath, [CORE[runtime]]];
  if (NAME.test(runtime)) {
    const plugin = `cl-${runtime}@cedarloom`;
    const folder = pluginFolder(plugin);
    const script = folder && join(folder, 'adapter', `${runtime}.mts`);
    if (!script || !existsSync(script)) throw new Error(`the runtime ${runtime} needs the plugin ${plugin}: install it with \`claude plugin install ${plugin}\``);
    return [process.execPath, [script]];
  }
  // The loader checks only that a path is absolute: an adapter plugin's folder changes with each update.
  if (!existsSync(runtime)) throw new Error(`the runtime ${runtime} is no file: set runtime in the machine config to the adapter's current path`);
  return /\.(mts|mjs|js)$/.test(runtime) ? [process.execPath, [runtime]] : [runtime, []];
}

// The watcher imports command and pluginFolder; only the command line runs the adapter.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const [runtime, ...args] = process.argv.slice(2);
  try {
    if (!runtime) throw new Error('usage: node runtime.mts <runtime> <subcommand> [arguments]');
    const [file, lead] = command(runtime);
    const run = spawnSync(file, [...lead, ...args], { stdio: 'inherit' });
    if (run.error) throw run.error;
    process.exit(run.status ?? 2);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  }
}

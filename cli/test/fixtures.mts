// The CLI tests' fixtures: a home with this repository's plugin installed, a faked repository and issue provider, and a faked latest release.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { copyPlugin, stagedSkills } from '../../packages/shared/test/bundled.mts';

const CLI = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));
const PLUGINS = fileURLToPath(new URL('../../plugins/', import.meta.url));
// The installed plugin's version in the fixtures: the command's own, which it requires.
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

// A Claude Code config whose installed plugin list names this repository's cedarloom plugin, a user config holding user,
// and an empty watcher state, where CedarLoom's latest release is v0.0.0 (released); returns a run of the command line.
export function setup(user) {
  const home = mkdtempSync(join(tmpdir(), 'cli-'));
  const list = { version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } };
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify(list));
  const file = join(home, 'config', 'cedarloom', 'cedarloom.json');
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(file, user);
  const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_CACHE_HOME: join(home, 'cache'), XDG_DATA_HOME: join(home, 'data'), CODEX_HOME: join(home, 'codex'), CEDARLOOM_SKILLS_DIR: stagedSkills(), ...released(home, 'v0.0.0') };
  delete env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  const run = (extra) => (...args) => spawnSync(process.execPath, [CLI, ...args], { env: { ...env, ...extra }, encoding: 'utf8', maxBuffer: 2 ** 30 });
  return { home, file, env, cli: Object.assign(run({}), { env: run }) };
}

// A copy of this repository's plugin as version in Codex's cache, since Codex loads no linked version folder, with its packages where a
// checkout has them; returns its folder.
export function codexPlugin(codex, version) {
  const cache = join(codex, 'plugins', 'cache', 'cedarloom'), folder = join(cache, 'cedarloom', version);
  mkdirSync(join(cache, 'cedarloom'), { recursive: true });
  const copy = copyPlugin(cache);
  renameSync(copy, folder);
  symlinkSync(folder, copy);
  return folder;
}

// Points setup's install at a plugin folder whose packages/providers/src/call.mts answers each repository and issue provider call by
// answer(capability, operation, repo, args, data), data from host.json: a value, an Error as the call's error, undefined as one not
// faked. It logs each call to calls.log; the rest of the checkout links to this one. host(data) writes host.json,
// calls() reads the log.
export function fakeHost(home, answer, data = {}) {
  const plugin = join(home, 'host', 'plugins', 'cedarloom');
  const own = fileURLToPath(new URL('../../packages/', import.meta.url)), packages = join(home, 'host', 'packages');
  mkdirSync(join(home, 'host', 'plugins'), { recursive: true });
  symlinkSync(join(PLUGINS, 'cedarloom'), plugin);
  mkdirSync(join(packages, 'providers', 'src'), { recursive: true });
  for (const entry of readdirSync(own)) if (entry !== 'providers') symlinkSync(join(own, entry), join(packages, entry));
  for (const entry of readdirSync(join(own, 'providers', 'src'))) if (entry !== 'call.mts') symlinkSync(join(own, 'providers', 'src', entry), join(packages, 'providers', 'src', entry));
  const file = join(home, 'host.json'), log = join(home, 'calls.log');
  writeFileSync(join(packages, 'providers', 'src', 'call.mts'), `import { appendFileSync, readFileSync } from 'node:fs';
const [capability, operation] = process.argv.slice(2);
const data = JSON.parse(readFileSync(${JSON.stringify(file)}, 'utf8'));
const answer = ${answer.toString()};
const answers = JSON.parse(readFileSync(0, 'utf8')).map(({ repo, args }) => {
  appendFileSync(${JSON.stringify(log)}, JSON.stringify([capability, operation, repo, args]) + '\\n');
  const value = answer(capability, operation, repo, args, data);
  return value instanceof Error ? { error: value.message } : value === undefined ? { error: capability + ' ' + operation + ' not faked' } : { value };
});
console.log(JSON.stringify(answers));
`);
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  const installed = JSON.parse(readFileSync(list, 'utf8'));
  installed.plugins['cedarloom@cedarloom'][0].installPath = plugin;
  writeFileSync(list, JSON.stringify(installed));
  const host = (d) => writeFileSync(file, JSON.stringify(d));
  host(data);
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { host, calls };
}

// The environment in which a fetch of CedarLoom's latest release answers tag, and any other fetch goes out as usual, or fails offline.
export function released(home, tag, offline = false) {
  const stub = join(home, `release-${tag}${offline ? '-offline' : ''}.mjs`);
  writeFileSync(stub, `const real = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (!String(url).endsWith('/repos/CedarLoom/cedarloom/releases/latest')) return ${offline ? "Promise.reject(new TypeError('fetch failed: offline'))" : 'real(url, init)'};
  return new Response(JSON.stringify({ tag_name: ${JSON.stringify(tag)} }));
};
`);
  return { NODE_OPTIONS: `--import=${stub}` };
}

// The lock an administrator puts on the guard (docs/plugins/guard.md#lock-the-guard): settings only an administrator writes run a copy of
// the guard that only an administrator writes. This prints the lock's files with the steps, and says what holds on this machine. It
// changes nothing, and runs the locked guard once with --probe alone.
// Usage: node lock.mts print
//        node lock.mts state [--probe]
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { userInfo } from 'node:os';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { lockedSettings } from '@cedarloom/config/guard-lock';
import { type Host, LOCK_FOLDER } from '@cedarloom/hosts/host';
import { type Agent, HOSTS } from '@cedarloom/hosts/registry';
import { help } from '@cedarloom/shared/help';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { stateFolder, userFolder } from '@cedarloom/shared/state';
import { PLACES, PROBE } from './locked.mts';

const HOOK = 'hooks/guard/guard.mts';
const CODE = new Set(['.mts', '.mjs', '.js', '.cjs']);
// The module an import or a require names.
const MODULES = /\b(?:from|import|require|load)[\s(]{0,9}(['"`])([^'"`\s$]+)\1/g;

// The guard's code in the plugin folder: each module its hook can load, with its text.
function modules(plugin: string): Map<string, string> {
  const files = new Map<string, string>(), left = [realpathSync(join(plugin, HOOK))];
  for (let file = left.pop(); file !== undefined; file = left.pop()) {
    if (files.has(file)) continue;
    const text = readFileSync(file, 'utf8');
    files.set(file, text);
    const { resolve: find } = createRequire(file);
    for (const [, , name = ''] of text.matchAll(MODULES)) {
      if (name.startsWith('node:')) continue;
      let found: string;
      // A quoted text that names no module, as in a comment.
      try { found = realpathSync(find(name)); } catch { continue; }
      if (CODE.has(extname(found))) left.push(found);
    }
  }
  return files;
}
/** The digest of the modules of the plugin folder, by path and text. */
function digest(plugin: string, files: Map<string, string>): string {
  const sum = createHash('sha256'), root = realpathSync(plugin);
  for (const [file, text] of [...files].map(([file, text]) => [relative(root, file), text] as const).sort(([a], [b]) => (a < b ? -1 : 1))) sum.update(`${file}\0${text}\0`);
  return sum.digest('hex');
}

// Where the lock stands, and who counts as an administrator beside root: tests set both.
export type Place = { root: string; admin: number };
const HERE: Place = { root: '/', admin: 0 };

// Why others than an administrator can change what path leads to, null where they cannot: the owner and the mode of each folder and link on its way.
// shortcut: access lists (ACLs) are not read; read them once an administrator grants a write by one.
function open(path: string, admin: number, links = 40): string | null {
  const parts = resolve(path).split(sep).slice(1);
  let at: string = sep;
  for (const [i, part] of ['', ...parts].entries()) {
    at = join(at, part);
    const { uid, gid, mode } = lstatSync(at), link = (mode & 0o170000) === 0o120000;
    if (uid !== 0 && uid !== admin) return `${at} belongs to the user ${uid}`;
    if (link) return links ? open(join(resolve(dirname(at), readlinkSync(at)), ...parts.slice(i)), admin, links - 1) : `${at} is a loop of links`;
    // In a folder with the sticky bit, as /tmp, nobody replaces another user's folder, but anybody adds a file.
    const sticky = (mode & 0o1000) !== 0 && i < parts.length - 1;
    if (!sticky && ((mode & 0o002) !== 0 || ((mode & 0o020) !== 0 && gid !== 0))) return `${at} can be written by other users`;
  }
  return null;
}
const openOf = (path: string, admin: number): string | null => { try { return open(path, admin); } catch (e) { return `${path} cannot be read (${(e as NodeJS.ErrnoException).code})`; } };

// Without these, as a shell reads code or options from them.
const RUN = ['/usr/bin/env', '-u', 'SHELLOPTS', '-u', 'BASHOPTS', '-u', 'BASH_ENV', '-u', 'ENV', '/bin/sh'];
export const runOf = (agent: string, folder: string) => [...RUN, join(folder, 'guard.sh'), '--agent', agent];
// guard.sh. It starts Node.js with an empty environment and gives the session's variables on a file descriptor, never as arguments, which other users can read.
export const scriptOf = (folder: string, node: string, set: [string, string][]) => `#!/bin/sh
# Runs CedarLoom's guard from this folder. Written from \`cedarloom guard lock\`.
{ /usr/bin/env -0 | /usr/bin/env -i ${set.map(([name, value]) => `${name}='${value}' `).join('')}'${node}' '${join(folder, 'plugin', HOOK)}' --locked '${join(folder, 'guard.json')}' --environment 3 "$@" 3<&0 0<&4 4<&-; } 4<&0
`;
const SCRIPT = new RegExp(` -i ((?:(?:${PLACES.join('|')})='[^']*' )*)'([^']+)' '`);

// outdated: it holds, with other guard code than the plugin; open: its settings let the user config switch the guard off.
export type LockState = { agent: Agent; state: 'locked' | 'outdated' | 'open' | 'faulty' | 'none'; problems: string[] };
type Locked = { agent: Agent; lock: NonNullable<Host['lock']> };
const LOCKED = (Object.entries(HOSTS) as [Agent, Host][]).flatMap(([agent, { lock }]): Locked[] => (lock ? [{ agent, lock }] : []));

// What is wrong with the lock's own folder, which every host shares, and whether it holds other guard code than plugin.
function folderState(folder: string, admin: number, plugin: string, env: NodeJS.ProcessEnv): { problems: string[]; outdated: boolean } {
  const script = join(folder, 'guard.sh'), copy = join(folder, 'plugin');
  const problems = [script, join(folder, 'guard.json')].flatMap((path) => openOf(path, admin) ?? []);
  const settings = lockedSettings(join(folder, 'guard.json'));
  if (settings.problem) problems.push(settings.problem);
  let text: string | null = null;
  try { text = readFileSync(script, 'utf8'); } catch { /* named above */ }
  const [, vars = '', node = ''] = SCRIPT.exec(text ?? '') ?? [];
  const set = [...vars.matchAll(/([A-Z_]+)='([^']*)'/g)].map(([, name = '', value = '']): [string, string] => [name, value]);
  if (text !== null && text !== scriptOf(folder, node, set)) problems.push(`${script} is not as cedarloom guard lock prints it`);
  else if (text !== null) {
    const own = openOf(node, admin);
    if (own) problems.push(`its Node.js: ${own}`);
    const there = { HOME: userInfo().homedir, ...Object.fromEntries(set) };
    for (const place of [userFolder, stateFolder]) if (place(env) !== place(there)) problems.push(`${script} leads the guard to ${place(there)}, where this user has ${place(env)}`);
  }
  try {
    const inside = readdirSync(copy, { recursive: true, encoding: 'utf8' }).map((path) => join(copy, path));
    const link = inside.find((path) => lstatSync(path).isSymbolicLink());
    if (link) problems.push(`${link} is a link, which the plugin has none of`);
    const code = modules(copy);
    const loose = [copy, ...inside, ...code.keys()].map((path) => openOf(path, admin)).find((why) => why !== null);
    if (loose) problems.push(loose);
    return { problems: [...new Set(problems)], outdated: digest(copy, code) !== digest(plugin, modules(plugin)) };
  } catch (e) { return { problems: [...new Set([...problems, `${copy} cannot be read (${(e as NodeJS.ErrnoException).code})`])], outdated: false }; }
}

// The call --probe plants: a locked rule refuses it whatever the settings are.
const PLANTED = 'cedarloom config set features.guard false';
// Why the hook of the lock does not refuse the planted call, null where it does. shell: started through the user's shell, as the agent does.
function probe(run: string[], shell: boolean, env: NodeJS.ProcessEnv): string | null {
  const [file = '', ...args] = shell ? [userInfo().shell || '/bin/sh', '-c', run.join(' ')] : run;
  const out = spawnSync(file, args, { env, input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: PROBE, cwd: '/', tool_name: 'Bash', tool_input: { command: PLANTED } }), encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' });
  let reason: unknown;
  try { reason = JSON.parse(out.stdout).hookSpecificOutput.permissionDecisionReason; } catch { /* named below */ }
  if (typeof reason === 'string' && reason.endsWith('[guard-settings]')) return null;
  const why = typeof reason === 'string' ? reason : out.error?.message ?? (out.stderr.split('\n').find(Boolean) || `it exited with ${out.status ?? out.signal}`);
  return `its hook did not refuse a planted change of the guard's settings: ${why}`;
}

/** The lock on this machine, for each host that has one. probed: whether its hook runs once with a planted call; plugin: the plugin whose guard code it is compared with. */
export function lockStates({ env = process.env, probed = false, plugin = PLUGIN, place: { root, admin } = HERE }: { env?: NodeJS.ProcessEnv; probed?: boolean; plugin?: string; place?: Place } = {}): LockState[] {
  const folder = join(root, LOCK_FOLDER);
  const found = LOCKED.map(({ agent, lock }) => {
    const file = join(root, lock.file(process.platform)), run = runOf(agent, folder);
    let text: string | null = null, problem: string | null = null;
    try { text = readFileSync(file, 'utf8'); } catch (e) { if (!['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code!)) problem = `${file} cannot be read (${(e as NodeJS.ErrnoException).code})`; }
    // A file other settings share may hold none of the lock.
    if (text !== null && lock.shared && !text.includes(join(folder, 'guard.sh'))) text = null;
    if (text !== null) problem = lock.holds(text, run) ? openOf(file, admin) : `${file} is not as cedarloom guard lock prints it`;
    return { agent, run, shell: lock.shell, set: text !== null || problem !== null, problem };
  });
  // The folder without a host that runs it locks nothing.
  const idle = !found.some(({ set }) => set);
  if (idle && !existsSync(folder)) return found.map(({ agent }) => ({ agent, state: 'none', problems: [] }));
  const shared = idle ? null : folderState(folder, admin, plugin, env);
  const settings = lockedSettings(join(folder, 'guard.json')), off = settings.settings.features?.guard === false;
  return found.map(({ agent, run, shell, set, problem }): LockState => {
    if (!shared) return { agent, state: 'faulty', problems: [`${folder} is there, but no settings of the agent run it`, ...(settings.problem ? [settings.problem] : [])] };
    if (!set) return { agent, state: 'none', problems: [] };
    const problems = [...(problem ? [problem] : []), ...shared.problems];
    const failed = probed && !problems.length && !off ? probe(run, shell, env) : null;
    if (failed) problems.push(failed);
    return { agent, state: problems.length ? 'faulty' : off ? 'open' : shared.outdated ? 'outdated' : 'locked', problems };
  });
}
/** Whether the lock keeps the guard on for some agent on this machine, whatever the user config says. */
export const locksOn = (states: LockState[]): boolean => states.some(({ state }) => state === 'locked' || state === 'outdated');

export const LOCK_STATES = { locked: 'locked', outdated: 'locked, with other guard code than the installed plugin: follow Update', open: 'not locked, as guard.json lets the user config switch the guard off', faulty: 'faulty', none: 'not locked' };
const steps = (lines: string[]) => lines.map((l) => `  ${l}`).join('\n');
// Written beside the file and moved over it, so no call meets half of one.
const written = (path: string, text: string) => `sudo tee '${path}.new' > /dev/null <<'EOF'\n${text}EOF\nsudo chown 0:0 '${path}.new'\nsudo chmod 644 '${path}.new'\nsudo mv '${path}.new' '${path}'`;

/** The lock's files and the steps to set it up, update it and remove it, as text. */
function lockText(env: NodeJS.ProcessEnv = process.env): string {
  // A checkout's packages are links out of the plugin's folder, and Node.js runs no TypeScript below node_modules.
  if (lstatSync(join(PLUGIN, 'node_modules', '@cedarloom', 'guard'), { throwIfNoEntry: false })?.isDirectory() !== true) throw new Error(`the lock needs an installed release of the plugin, not the checkout in ${PLUGIN}`);
  const own = join(LOCK_FOLDER, 'node');
  const node = [process.execPath, '/usr/local/bin/node', '/usr/bin/node', own].find((path) => openOf(path, 0) === null);
  const set = PLACES.flatMap((name): [string, string][] => (env[name] ? [[name, env[name]]] : []));
  const quoted = [PLUGIN, node ?? '', ...set.map(([, value]) => value)].find((value) => /['\n]/.test(value));
  if (quoted !== undefined) throw new Error(`the lock takes no path with a quote or a line break: ${quoted}`);
  // sudo takes the stricter of the two umasks, so a file is readable from its start.
  const copy = [
    'umask 022',
    `sudo mkdir -p ${LOCK_FOLDER}`,
    `sudo rm -rf ${LOCK_FOLDER}/plugin.new`,
    `sudo cp -R '${PLUGIN.replace(/\/$/, '')}' ${LOCK_FOLDER}/plugin.new`,
    `sudo find ${LOCK_FOLDER}/plugin.new -type l -delete`,
    `sudo chown -R 0:0 ${LOCK_FOLDER}/plugin.new`,
    `sudo chmod -R u=rwX,go=rX ${LOCK_FOLDER}/plugin.new`,
    `sudo rm -rf ${LOCK_FOLDER}/plugin`,
    `sudo mv ${LOCK_FOLDER}/plugin.new ${LOCK_FOLDER}/plugin`,
  ].join('\n');
  const hosts = LOCKED.map(({ agent, lock }) => {
    const file = lock.file(process.platform), text = lock.text(runOf(agent, LOCK_FOLDER));
    const shared = lock.shared && existsSync(file) ? `${file} exists. Add these lines to it by hand, each as printed and below its table:\n\n${text}` : `sudo mkdir -p '${dirname(file)}'\n${written(file, text)}`;
    return `# ${HOSTS[agent].name}\n${shared}`;
  });
  return `The lock on CedarLoom's guard
${steps(lockStates({ env }).map(({ agent, state, problems }) => `${HOSTS[agent].name}: ${LOCK_STATES[state]}${problems.length ? ` (${problems.join('; ')})` : ''}`))}

This command only prints. An administrator runs the steps in a terminal, outside every agent session.
${process.platform === 'linux' ? '' : 'The lock is tried on Linux only: check it with `cedarloom doctor` before you rely on it here.\n'}With the lock, the guard stays on whatever the user config says, unless guard.json also holds {"features": {"guard": false}}.
Which rules are off, guard.json alone says, for every agent on this machine. The plugin's own hook goes on beside the lock.
What the lock does not cover: https://github.com/CedarLoom/cedarloom/blob/main/docs/plugins/guard.md#lock-the-guard

SET UP

1. Node.js that only an administrator can write
${node ? steps([`${node} is one, and guard.sh below runs it.${node === process.execPath ? '' : ` The plugin needs 22.18 or newer in line 22, or 24.3 or newer: check ${node} --version`}`]) : steps([
    'This machine has none: the lock would run a Node.js any session can replace.',
    `Install the official build from https://nodejs.org/en/download, check its SHASUMS256.txt, and copy its bin/node to ${own}:`,
    `umask 022; sudo mkdir -p ${LOCK_FOLDER} && sudo cp bin/node ${own} && sudo chown 0:0 ${own} && sudo chmod 755 ${own}`,
    'A Node.js of a version manager or of Homebrew does not do: its files or libraries belong to a user.',
  ])}

2. The guard's code, right after \`cedarloom update\`, in the same terminal as the steps below

${copy}

3. The locked settings and the script that starts the guard

${written(join(LOCK_FOLDER, 'guard.json'), `${JSON.stringify({ features: { guard: true } }, null, 2)}\n`)}
${written(join(LOCK_FOLDER, 'guard.sh'), scriptOf(LOCK_FOLDER, node ?? own, set))}

To switch a rule off on this machine, name it in guard.json by its id (\`cedarloom guard list\`), as in the user config.
On a machine with a lock, follow UPDATE first: guard code of another version may refuse what the file holds.
${steps(JSON.stringify({ features: { guard: true }, guard: { rules: { 'cedarloom-model': { enabled: false } } } }, null, 2).split('\n'))}

4. The settings of each agent you use, last, as they start the lock

${hosts.join('\n\n')}

5. Restart the agents and check the lock: \`cedarloom doctor\`

UPDATE

\`cedarloom doctor\` says when the installed plugin holds newer guard code. Then repeat step 2, and step 4 where it says that an agent's settings are not as printed. A release that leaves the guard's code alone asks for nothing.

REMOVE

The settings of the agents first: without the folder they refuse every call.
${steps(LOCKED.map(({ agent, lock }) => `${HOSTS[agent].name}: ${lock.shared ? `take the lines of step 4 out of ${lock.file(process.platform)}` : `sudo rm '${lock.file(process.platform)}'`}`))}
  Then: sudo rm -rf ${LOCK_FOLDER}

A BROKEN FILE

- guard.json missing, broken, a link, with a key, a rule or a value it may not hold, or open to a change by the session's user: the guard stays on, with every rule.
- guard.sh, the code or Node.js missing or broken: every shell, file and MCP call of the agents is refused until an administrator repairs it.
${LOCKED.map(({ agent, lock }) => `- ${lock.file(process.platform)}: ${lock.broken} (${HOSTS[agent].name})`).join('\n')}
`;
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    const { values, positionals: [verb] } = parseArgs({ args: process.argv.slice(2), allowPositionals: true, options: { probe: { type: 'boolean' } } });
    if (verb === 'print') process.stdout.write(lockText());
    else if (verb === 'state') process.stdout.write(`${JSON.stringify(lockStates({ probed: values.probe === true }))}\n`);
    else throw new Error('usage: lock.mts print | state [--probe]');
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}

// Child processes and the git settings their output holds, for the core and what hookFreeGit shares with the watcher: text safe for the
// terminal, the environment of git and of a provider's CLI, and sh. It imports no module of the plugin, so any layer above shared may use it.
import { execFileSync } from 'node:child_process';

// Text of a file, a path, a remote or a program on its way to the terminal: a control or format character could rewrite the line or cut the message, so each becomes a ?, or what `to` gives.
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
export const escaped = (text: string, to: string | ((c: string) => string) = '?'): string => (typeof to === 'string' ? text.replace(CONTROL, to) : text.replace(CONTROL, to));
// JSON on its way to the terminal: JSON.stringify escapes U+0000 to U+001F in strings and leaves the rest of escaped()'s characters, which become \u escapes.
export const printableJson = (value: unknown, space?: number): string => JSON.stringify(value, null, space).replace(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => [...Array(c.length).keys()].map((i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, '0')}`).join(''));

// Started from a hook or `git rebase --exec`, these variables name another repository and carry that command's -c settings: neither reaches git here, and git fails instead of asking.
// Any case: Windows ignores the case of a variable's name.
export const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/i;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
// The variables that point a provider's CLI at another repository than the one named, by its program: the tracker contract lists each
// with its provider (packages/contracts/src/tracker.mts), and no child process here gets one.
export const REPOSITORY_VARS = { gh: 'GH_REPO', glab: 'GITLAB_REPO' } as const;
const ELSEWHERE = new Set<string>(Object.values(REPOSITORY_VARS));
export const childEnv = (): NodeJS.ProcessEnv => {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !ELSEWHERE.has(k) && !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k)))),
    GIT_TERMINAL_PROMPT: '0',
    // A worker shares the git directory: a replace ref it wrote must not swap one object for another.
    GIT_NO_REPLACE_OBJECTS: '1',
    // Nor a promisor remote it configured run its transport command to fetch a missing object. A git that ignores this variable (unpatched releases below 2.45) still fetches lazily; hookFreeGit refuses any promisor (partialClone).
    GIT_NO_LAZY_FETCH: '1',
  };
};
// The watcher's children, gh among them: the caller's environment without the variables that point git or a provider's CLI (GH_REPO) at another repository, with git's prompts off.
export const watcherEnv = (): NodeJS.ProcessEnv => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !ELSEWHERE.has(k) && !REPO_VARS.test(k))), GIT_TERMINAL_PROMPT: '0' });
// Runs its first argument with the rest as arguments in a process group of its own, which it kills when told to stop. It stays in the
// caller's group itself, so what ends that group, as `cedarloom stop` does the watcher's, ends the program too. It passes the output on
// and ends when that closes, not when the program exits: a child the program left behind may hold it open until the time limit.
const IN_GROUP = `const [file, ...args] = process.argv.slice(1);
let c;
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => { try { process.kill(-c.pid, 'SIGKILL'); } catch {} process.exit(1); });
c = require('node:child_process').spawn(file, args, { stdio: ['inherit', 'pipe', 'pipe'], detached: true, windowsHide: true });
c.stdout.pipe(process.stdout);
c.stderr.pipe(process.stderr);
c.on('error', (e) => { console.error(e.message); process.exit(1); });
c.on('close', (code) => { process.exitCode = code ?? 1; });`;
// 64 MB: a thousand pull requests with their bodies do not fit Node's default of 1 MB. Two minutes by default: a stalled transfer or a prompt ssh waits at ends; SIGKILL, since a child that ignores SIGTERM would outlive the timeout. env adds to the child's environment.
// encoding 'buffer' gives the output as bytes, up to 128 MiB, past the 100 MiB GitHub takes in a file; input: the program's stdin.
// group: the timeout ends what the program started too, as git's ssh, which SIGKILL to the program alone leaves running (IN_GROUP).
// Such a program has no terminal to ask at.
export function sh(cwd: string, cmd: string, args: string[], timeout?: number, env?: Record<string, string>, encoding?: 'utf8', input?: string, group?: boolean): string;
export function sh(cwd: string, cmd: string, args: string[], timeout: number | undefined, env: Record<string, string> | undefined, encoding: 'buffer', input?: string, group?: boolean): Buffer;
export function sh(cwd: string, cmd: string, args: string[], timeout: number | undefined, env: Record<string, string> | undefined, encoding: 'utf8' | 'buffer', input?: string, group?: boolean): string | Buffer;
export function sh(cwd: string, cmd: string, args: string[], timeout = 120_000, env: Record<string, string> = {}, encoding: 'utf8' | 'buffer' = 'utf8', input?: string, group = false): string | Buffer {
  const run = () => execFileSync(group ? process.execPath : cmd, group ? ['-e', IN_GROUP, '--', cmd, ...args] : args, { cwd, env: { ...childEnv(), ...env }, encoding, ...(input === undefined ? { stdio: ['ignore', 'pipe', 'pipe'] } : { input: Buffer.from(input), stdio: ['pipe', 'pipe', 'pipe'] }), maxBuffer: encoding === 'buffer' ? 128 << 20 : 64 << 20, timeout, killSignal: group ? 'SIGTERM' : 'SIGKILL' });
  if (!group) return run();
  try { return run(); } catch (e) {
    // Node names the wrapper.
    const { code, stderr } = e as { code?: string; stderr?: string | Buffer };
    (e as Error).message = code === 'ETIMEDOUT' ? `${cmd} ended at its time limit of ${timeout / 1000} s` : `Command failed: ${[cmd, ...args].join(' ')}\n${String(stderr ?? '')}`;
    throw e;
  }
}

// -z prints the scope, then the key, a line break and the value of each setting: [scope, key, value] each.
// The split keeps its trailing empty string, [scope, key, value, ''], as flow-run state stored on disk compares it.
type Setting = [scope: string, key: string, ...rest: string[]];
export const settings = (output: string): Setting[] => output.split('\0').flatMap((entry, i, all): Setting[] => (i % 2 ? [[all[i - 1] ?? '', ...(entry.split(/\n(.*)/s) as [string, ...string[]])]] : []));
export const OWN: string[] = ['local', 'worktree'];
// A subsection can hold a URL with a token in it, so only the section and the name are shown.
export const redacted = (key: string): string => escaped(key.replace(/^([^.]+)\..+\.([^.]+)$/s, '$1.*.$2'));
// A setting that makes a remote a promisor, at any scope and under any remote name: some git releases run its lazy fetch in spite of GIT_NO_LAZY_FETCH.
const PROMISOR = /^(?:remote\.(.+)\.(?:promisor|partialclonefilter)|extensions\.partialclone)$/is;
export const partialClone = (found: Setting[]): boolean => found.some(([, key]) => PROMISOR.test(key));

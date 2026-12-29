// git found in an absolute folder of PATH, and hookFreeGit: git in a checkout that a worker shares, for the watcher and the session
// providers (docs/providers/session.md, The plain provider).
import { accessSync, closeSync, constants, openSync, statSync } from 'node:fs';
import { devNull } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { OWN, partialClone, redacted, settings, sh } from './child.mts';

// A program from an absolute folder of path, never by its bare name: Windows looks in the working folder, a project, first.
export const program = (name: string, path = process.env['PATH']) =>
  (path ?? '')
    .split(delimiter)
    .filter((folder) => isAbsolute(folder))
    .map((folder) => join(folder, process.platform === 'win32' ? `${name}.exe` : name))
    .find((file) => {
      try {
        return statSync(file).isFile();
      } catch {
        return false;
      }
    });

// As program, an executable file only.
export const executable = (name: string) => (process.env['PATH'] ?? '').split(delimiter).filter((folder) => isAbsolute(folder))
  .map((folder) => join(folder, process.platform === 'win32' ? `${name}.exe` : name))
  .find((path) => { try { accessSync(path, constants.X_OK); return statSync(path).isFile(); } catch { return false; } });

export const gitProgram = () => program('git');

// Whether this process has a controlling terminal, where ssh asks, whatever its stdin is.
const hasTerminal = () => { try { closeSync(openSync('/dev/tty', 'r')); return true; } catch { return false; } };

// The git diff ranges of every change a branch makes against base: committed, staged and in the working tree; untracked files are
// listed apart. A working tree that restores a committed or staged change hides it from the last range only.
export const branchDiffs = (base: string) => [[base, 'HEAD'], ['--cached', base], [base]];

// Settings of the repository's own config (local or worktree scope, which a worker can write) that run a command or send a fetch elsewhere, but hook.<name>, which -c turns off here.
const RUNS = /^(?:filter\..*|lfs\.(?:extension|customtransfer)\..*|merge\..*\.driver|diff\.external|diff\..*\.(?:textconv|command)|gpg(?:\..*)?\.program|gpg\.ssh\.defaultkeycommand|url\..*\.(?:insteadof|pushinsteadof)|remote\..*\.(?:uploadpack|receivepack|proxy|vcs)|protocol\.(?:.*\.)?allow|http\.(?:.*\.)?(?:proxy|sslverify|sslcainfo|sslcapath|curloptresolve)|(?:fetch|transfer)\.bundleuri|core\.(?:sshcommand|alternaterefscommand|gitproxy|askpass|pager|editor)|sequence\.editor|gc\.recentobjectshook|credential\..*|include(?:if)?\..*)$/is;

// git in the project with no hook, no fsmonitor, no ext:: transport, no submodule, no lazy fetch and no automatic maintenance, which a worker sharing this git directory could have configured, and in the C locale, as callers parse its output. core.hooksPath does not reach a hook that git config defines (git 2.54), so each hook.<name> is turned off as well. timeout: each git call's, in milliseconds (sh's default when undefined). env: variables git gets besides, as GIT_INDEX_FILE, and those it loses, set undefined.
export function hookFreeGit(project: string, program = gitProgram(), timeout?: number, env: Record<string, string | undefined> = {}): (...args: string[]) => string {
  const git = guardedGit(project, program, timeout, env);
  return (...args: string[]) => git('utf8', args, undefined) as string;
}

// Whether git is configured to sign commits (commit.gpgsign = true). git commit-tree is plumbing and ignores commit.gpgsign without -S.
export function gitSigns(git: (...args: string[]) => string): boolean {
  try { return git('config', '--type=bool', '--get', 'commit.gpgsign').trim() === 'true'; } catch (e) {
    if ((e as { status?: number }).status === 1) return false;
    throw e;
  }
}
// As hookFreeGit, with input as git's stdin and its output as bytes, as an object's content is stored (cat-file --batch).
export function hookFreeGitBatch(project: string, program = gitProgram(), timeout?: number, env: Record<string, string | undefined> = {}): (args: string[], input: string) => Buffer {
  const git = guardedGit(project, program, timeout, env);
  return (args: string[], input: string) => git('buffer', args, input) as Buffer;
}

// git in project as hookFreeGit runs it, each call's output in encoding, with input as its stdin where given.
function guardedGit(project: string, program: string | undefined, timeout: number | undefined, env: Record<string, string | undefined>): (encoding: 'utf8' | 'buffer', args: string[], input: string | undefined) => string | Buffer {
  if (!program) throw new Error('git is in no absolute folder of PATH');
  // core.hooksPath and core.fsmonitor of the repository's config are neutralized by these -c settings, not refused.
  // --no-optional-locks: status does not write the refreshed index, so it never holds index.lock while a worker's own git runs.
  // core.commitGraph=false: git takes a commit's tree from a commit-graph file unchecked, which a worker could write; the commit itself
  // is read instead.
  const raw = (encoding: 'utf8' | 'buffer', args: string[], input?: string, group = false): string | Buffer => sh(project, program, ['--no-replace-objects', '--no-optional-locks', '-C', project, '-c', `core.hooksPath=${devNull}`, '-c', 'core.fsmonitor=false', '-c', 'core.commitGraph=false', '-c', 'protocol.ext.allow=never', '-c', 'submodule.recurse=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], timeout, { ...env, LC_ALL: 'C' }, encoding, input, group);
  const run = (...args: string[]) => raw('utf8', args) as string;
  return (encoding, args, input) => {
    // The git command, after the -c settings a caller puts first.
    let at = 0;
    while (args[at] === '-c') at += 2;
    const command = args[at] ?? '';
    // Listed before each call: the config can change between two of them. A setting written after this listing is the known window: only the -c settings hold then.
    const listed = settings(run('config', '--show-scope', '-z', '--list'));
    if (partialClone(listed)) throw new Error('git config names a promisor remote or a partial clone filter, whose lazy fetch can run a command');
    const runs = [...new Set(listed.filter(([scope, key]) => OWN.includes(scope) && RUNS.test(key)).map(([, key]) => redacted(key)))];
    if (runs.length) throw new Error(`the git config of ${project} sets ${runs.join(', ')}, which can make git run a command or fetch from elsewhere; remove it to go on`);
    const hooks = [...new Set(listed.map(([, key]) => /^hook\.(.+)\.[^.]+$/is.exec(key)?.[1]).filter((name) => name !== undefined))];
    // -c splits at the first =, so such a name could not be turned off.
    if (hooks.some((name) => name.includes('='))) throw new Error('git config defines a hook whose name holds =, which -c cannot turn off');
    // status runs git in each gitlink of the index that holds a repository, under that repository's own config, which the listing above does not read; worktree remove refuses such a worktree too. Any gitlink: core.worktree can move the folder git checks out of reach of a path test here.
    if (command === 'status' && run('ls-files', '--stage', '-z').split('\0').some((entry) => entry.startsWith('160000 '))) throw new Error(`${project} holds a submodule, whose own git config git status would use`);
    // A fetch would also fetch submodules, in their own repositories and under their config: the option wins over fetch.recurseSubmodules and submodule.<name>.fetchRecurseSubmodules.
    const call = command === 'fetch' ? [...args.slice(0, at + 1), '--no-recurse-submodules', ...args.slice(at + 1)] : args;
    // A call to a remote starts ssh, which SIGKILL to git alone leaves running, so it gets a process group that ends with it (sh); not
    // where there is a terminal to ask at.
    const remote = ['fetch', 'ls-remote', 'push'].includes(command) && process.platform !== 'win32' && !hasTerminal();
    return raw(encoding, [...hooks.flatMap((name) => ['-c', `hook.${name}.enabled=false`]), ...call], input, remote);
  };
}

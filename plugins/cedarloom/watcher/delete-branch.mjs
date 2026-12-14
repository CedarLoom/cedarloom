// hookFreeGit: git in a checkout that a worker shares, for the watcher and the plain and terminal runtimes; RUNS also guards the Herdr, Orca and T3 Code adapters' own git (docs/runtime-adapters.md, The plain adapter).
import { devNull } from 'node:os';
import { gitProgram } from '../hooks/git-program.mts';
import { OWN, partialClone, redacted, settings, sh } from './policy.mjs';

// Settings of the repository's own config (local or worktree scope, which a worker can write) that run a command or send a fetch elsewhere, but hook.<name>, which -c turns off here.
export const RUNS = /^(?:filter\..*|merge\..*\.driver|diff\.external|diff\..*\.(?:textconv|command)|gpg(?:\..*)?\.program|gpg\.ssh\.defaultkeycommand|url\..*\.(?:insteadof|pushinsteadof)|remote\..*\.(?:uploadpack|receivepack|proxy|vcs)|protocol\.(?:.*\.)?allow|http\.(?:.*\.)?(?:proxy|sslverify|sslcainfo|sslcapath|curloptresolve)|(?:fetch|transfer)\.bundleuri|core\.(?:sshcommand|alternaterefscommand|gitproxy|askpass|pager|editor)|sequence\.editor|credential\..*|include(?:if)?\..*)$/is;

// git in the project with no hook, no fsmonitor, no ext:: transport, no submodule and no lazy fetch, which a worker sharing this git directory could have configured, and in the C locale, as callers parse its output. core.hooksPath does not reach a hook that git config defines (git 2.54), so each hook.<name> is turned off as well. timeout: each git call's, in milliseconds (sh's default when undefined).
export function hookFreeGit(project, program = gitProgram(), timeout = undefined) {
  if (!program) throw new Error('git is in no absolute folder of PATH');
  // core.hooksPath and core.fsmonitor of the repository's config are neutralized by these -c settings, not refused.
  // --no-optional-locks: status does not write the refreshed index, so it never holds index.lock while the worker's own git runs.
  const run = (...args) => sh(project, program, ['--no-replace-objects', '--no-optional-locks', '-C', project, '-c', `core.hooksPath=${devNull}`, '-c', 'core.fsmonitor=false', '-c', 'protocol.ext.allow=never', '-c', 'submodule.recurse=false', ...args], timeout, { LC_ALL: 'C' });
  return (...args) => {
    // Listed before each call: the config can change between two of them. A setting written after this listing is the known window: only the -c settings hold then.
    const listed = settings(run('config', '--show-scope', '-z', '--list'));
    if (partialClone(listed)) throw new Error('git config names a promisor remote or a partial clone filter, whose lazy fetch can run a command');
    const runs = [...new Set(listed.filter(([scope, key]) => OWN.includes(scope) && RUNS.test(key)).map(([, key]) => redacted(key)))];
    if (runs.length) throw new Error(`the git config of ${project} sets ${runs.join(', ')}, which can make git run a command or fetch from elsewhere; remove it to go on`);
    const hooks = [...new Set(listed.map(([, key]) => /^hook\.(.+)\.[^.]+$/is.exec(key)?.[1]).filter((name) => name !== undefined))];
    // -c splits at the first =, so such a name could not be turned off.
    if (hooks.some((name) => name.includes('='))) throw new Error('git config defines a hook whose name holds =, which -c cannot turn off');
    // status runs git in each gitlink of the index that holds a repository, under that repository's own config, which the listing above does not read; worktree remove refuses such a worktree too. Any gitlink: core.worktree can move the folder git checks out of reach of a path test here. --ignore-submodules=all skips every gitlink and wins over the config's ignore settings, so it passes as the only option before -- that its negation or an abbreviation of either could take back.
    const options = args.slice(0, args.includes('--') ? args.indexOf('--') : args.length);
    const ignoresAll = options.includes('--ignore-submodules=all') && options.filter((a) => /^--(?:no-)?ig/.test(a)).length === 1;
    if (args[0] === 'status' && !ignoresAll && run('ls-files', '--stage', '-z').split('\0').some((entry) => entry.startsWith('160000 '))) throw new Error(`${project} holds a submodule, whose own git config git status would use`);
    // A fetch would also fetch submodules, in their own repositories and under their config: the option wins over fetch.recurseSubmodules and submodule.<name>.fetchRecurseSubmodules.
    const call = args[0] === 'fetch' ? ['fetch', '--no-recurse-submodules', ...args.slice(1)] : args;
    return run(...hooks.flatMap((name) => ['-c', `hook.${name}.enabled=false`]), ...call);
  };
}

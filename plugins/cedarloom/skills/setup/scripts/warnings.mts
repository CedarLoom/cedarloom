// What setup warns about: on GitHub, a gh login that is an admin of the repository, and no active ruleset that blocks deleting or
// moving the release tags, or force pushes to and deletion of the branch stable. An experimental provider the user or local config
// picks for the repository. On an Apple silicon Mac, a Podman machine without Rosetta. A warning blocks nothing.
// Usage: node warnings.mts <owner/repo> [<a release tag, such as app-v1.0.0>]
// Exit 0 with one warning per line (no line: nothing found), 2 usage error.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { programOf } from '../../backlog/scripts/backlog.mts';
import type { RepositoryProvider } from '../../../providers/repository/contract.mts';
import { ghProgram, github, runner } from '../../../providers/repository/github.mts';
import { resolveConfig } from '../../../core/config.mts';
import { help } from '../../../core/help.mts';

type Ruleset = { target?: string; enforcement?: string; current_user_can_bypass?: string; conditions?: { ref_name?: { include?: string[]; exclude?: string[] } }; rules?: { type: string }[] };
// What GitHub says about the repository; stable: whether the branch exists; tag: a release tag name, none where nothing releases.
export type Facts = { repo: string; admin: boolean; defaultBranch: string; rulesets: Ruleset[]; stable: boolean; tag?: string | undefined };

// As the GitHub repository provider's REPO_NAME: no . or .. as the repository.
const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._-]+$/;

// A ruleset ref pattern as a test: ~ALL, ~DEFAULT_BRANCH, else Ruby's File.fnmatch with FNM_PATHNAME on the full ref, as GitHub's
// ruleset docs say: no wildcard or [set] matches /, **/ at the start of a folder is zero or more folders, any other ** is *.
// [!set] and [^set] complement the set as in fnmatch. Git ref names hold no [, ?, * or \, so these are never literal in a ref.
function matcher(pattern: string, defaultBranch: string): (ref: string) => boolean {
  if (pattern === '~ALL') return () => true;
  if (pattern === '~DEFAULT_BRANCH') return (ref) => ref === `refs/heads/${defaultBranch}`;
  const source = pattern.replace(/\*\*\/|\*+|\?|\[[^\]]*\]|[^]/g, (t, at: number) => {
    if (t === '**/') return at === 0 || pattern[at - 1] === '/' ? '(?:[^/]*/)*' : '[^/]*/';
    if (t[0] === '*') return '[^/]*';
    if (t === '?') return '[^/]';
    if (t.length > 1) return `(?!/)[${t.slice(1, -1).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
    return t.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  });
  let re: RegExp;
  try {
    re = new RegExp(`^${source}$`);
  } catch {
    return () => false; // a set such as [z-a], which fnmatch matches nothing with
  }
  return (ref) => re.test(ref);
}

// The rule types of the active rulesets of target that cover ref and that the gh login can neither always bypass nor is exempt
// from; an exclude pattern wins over an include one.
function ruleTypes({ rulesets, defaultBranch }: Facts, target: 'branch' | 'tag', ref: string): Set<string> {
  const covers = (patterns: string[] | undefined) => (patterns ?? []).some((p) => matcher(p, defaultBranch)(ref));
  const active = rulesets.filter((r) => r.enforcement === 'active' && !['always', 'exempt'].includes(r.current_user_can_bypass ?? '') && (r.target ?? 'branch') === target && covers(r.conditions?.ref_name?.include) && !covers(r.conditions?.ref_name?.exclude));
  return new Set(active.flatMap((r) => (r.rules ?? []).map((rule) => rule.type)));
}

export function warnings(facts: Facts): string[] {
  const found: string[] = [];
  if (facts.admin) found.push(`Your gh login is an admin of ${facts.repo}: a session under it can change settings, rulesets and protected refs that the GitHub guard does not recognize. Give agents a login with write access.`);
  if (facts.tag !== undefined) {
    const types = ruleTypes(facts, 'tag', `refs/tags/${facts.tag}`);
    if (!types.has('deletion') || !types.has('update')) found.push(`No active ruleset of ${facts.repo} blocks deleting and moving the release tag ${facts.tag}: add a tag ruleset with "Restrict deletions" and "Restrict updates".`);
  }
  if (facts.stable) {
    const types = ruleTypes(facts, 'branch', 'refs/heads/stable');
    if (!types.has('deletion') || !types.has('non_fast_forward')) found.push(`No active ruleset of ${facts.repo} blocks force pushes to and deletion of the branch stable: add a branch ruleset with "Restrict deletions" and "Block force pushes".`);
  }
  return found;
}

// One warning per experimental provider of a resolved config.
export const providerWarnings = ({ providers, experimental }: { providers: Record<string, string>; experimental: string[] }) =>
  experimental.map((c) => `The ${c} provider ${providers[c]} is experimental: CedarLoom has not run it against a live account.`);

// What `podman machine inspect` says about a machine.
export type Machine = { Name?: string; Rosetta?: boolean };

// On Apple silicon, a Podman machine without Rosetta runs amd64 containers under qemu user emulation, which is slow and whose
// crashes write core files of many gigabytes.
export const rosettaWarnings = (machines: Machine[]): string[] => machines.filter((m) => m.Rosetta !== true).map((m) => `The Podman machine ${m.Name ?? '(unnamed)'} runs without Rosetta, so amd64 containers run under qemu emulation: set rosetta = true under [machine] in containers.conf, then restart the machine.`);

const firstLine = (e: unknown) => ((e as { stderr?: string }).stderr || (e as Error).message || '').split('\n')[0]?.replace(/[\p{Cc}\p{Cf}]/gu, '?') ?? '';

// The facts from GitHub, and a warning for each read that failed: nothing it cannot read passes as safe.
export function gather(repo: string, tag: string | undefined, repository: RepositoryProvider): { facts: Facts; failed: string[] } {
  const failed: string[] = [];
  const read = <T,>(what: string, get: () => T, fallback: T, missing?: T): T => {
    try {
      return get();
    } catch (e) {
      if (missing !== undefined && /HTTP 404/.test(firstLine(e))) return missing;
      failed.push(`Could not read ${what} of ${repo} (${firstLine(e)}): check it on GitHub.`);
      return fallback;
    }
  };
  const meta = read<{ permissions?: { admin?: boolean }; default_branch?: string }>('the repository', () => repository.repository(repo), {});
  const list = read<{ id: number }[][]>('the rulesets', () => repository.rulesets(repo), []).flat();
  const rulesets = list.map((r) => read<Ruleset>(`ruleset ${r.id}`, () => repository.ruleset(repo, r.id), {}));
  const stable = read<boolean | object>('the branch stable', () => repository.branch(repo, 'stable'), true, false) !== false;
  return { facts: { repo, admin: meta.permissions?.admin === true, defaultBranch: meta.default_branch ?? '', rulesets, stable, tag }, failed };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) {
  const [repo, tag, ...rest] = process.argv.slice(2);
  const program = ghProgram();
  if (!repo || !REPO.test(repo) || rest.length || !program) {
    console.error(program ? 'usage: node warnings.mts <owner/repo> [<release tag>]' : 'gh is not in an absolute folder of PATH');
    process.exitCode = 2;
  } else {
    const { facts, failed } = gather(repo, tag, github(runner({ program, timeout: 60_000, maxBuffer: 1 << 20 })));
    const hosts: string[] = [];
    try { hosts.push(...providerWarnings(resolveConfig({ project: null, repo }))); } catch (e) { hosts.push(`Could not read the providers of ${repo} (${firstLine(e)}): run cedarloom config show.`); }
    const machine: string[] = [];
    // shortcut: process.arch reads x64 for a Node.js that itself runs under Rosetta, which then skips the check.
    const podman = process.platform === 'darwin' && process.arch === 'arm64' ? programOf('podman') : undefined;
    if (podman) {
      const run = (args: string[]) => JSON.parse(execFileSync(podman, ['machine', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 60_000, killSignal: 'SIGKILL' }));
      try {
        // Rosetta applies to applehv machines only; no such machine: nothing to check.
        const names = ((run(['list', '--format', 'json']) ?? []) as { Name: string; VMType?: string }[]).filter((m) => m.VMType === 'applehv').map((m) => m.Name);
        if (names.length) machine.push(...rosettaWarnings(run(['inspect', ...names]) as Machine[]));
      } catch (e) {
        machine.push(`Could not read the Podman machines (${firstLine(e)}): check that they run with Rosetta.`);
      }
    }
    for (const line of [...failed, ...warnings(facts), ...hosts, ...machine]) console.log(line);
  }
}

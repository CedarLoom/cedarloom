// What setup warns about: on GitHub, a gh login that is an admin of the repository, and no active ruleset that blocks deleting or
// moving the release tags, or force pushes to and deletion of the branch stable. An experimental provider or container-sandboxed
// Antigravity worker the user or local config picks. On an Apple silicon Mac, a Podman machine without Rosetta. A warning blocks nothing.
// Usage: node warnings.mts <owner/repo>
// Exit 0 with one warning per line (no line: nothing found), 2 usage error.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { program } from '@cedarloom/shared/git';
import type { RepositoryProvider, Ruleset } from '@cedarloom/contracts/tracker';
import { resolveConfig } from '@cedarloom/config/config';
import { hosted, hostProgram, runner } from '@cedarloom/providers/registry';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { help } from '@cedarloom/shared/help';

// What GitHub says about the repository; stable: whether the branch exists; tag: the newest release's tag, none where nothing releases.
export type Facts = { repo: string; admin: boolean; defaultBranch: string; rulesets: Ruleset[]; stable: boolean; tag?: string | undefined };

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
  const covers = (patterns: string[]) => patterns.some((p) => matcher(p, defaultBranch)(ref));
  const active = rulesets.filter((r) => r.active && !r.bypassed && r.target === target && covers(r.include) && !covers(r.exclude));
  return new Set(active.flatMap((r) => r.rules));
}

export function warnings(facts: Facts): string[] {
  const found: string[] = [];
  if (facts.admin) found.push(`Your gh login is an admin of ${facts.repo}: a session under it can change settings, rulesets and protected refs that the guard does not recognize. Give agents a login with write access.`);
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
const providerWarnings = ({ providers, experimental }: { providers: Record<string, string>; experimental: string[] }) =>
  experimental.map((c) => `The ${c} provider ${providers[c]} is experimental: CedarLoom has not run it against a live account.`);

// One warning when the user config configures a container-sandboxed Antigravity worker (workers.antigravityToken).
export const sandboxWarnings = ({ sandbox, workers }: { sandbox?: string; workers?: { antigravityToken?: unknown } }) =>
  workers?.antigravityToken ? [`Antigravity workers in a ${sandbox === 'podman' || sandbox === 'docker' ? sandbox : 'podman or docker'} sandbox (workers.antigravityToken) are experimental: CedarLoom has not confirmed a full headless run to a commit against a billed Gemini API key.`] : [];

// What `podman machine inspect` says about a machine.
export type Machine = { Name?: string; Rosetta?: boolean };

// On Apple silicon, a Podman machine without Rosetta runs amd64 containers under qemu user emulation, which is slow and whose
// crashes write core files of many gigabytes.
export const rosettaWarnings = (machines: Machine[]): string[] => machines.filter((m) => m.Rosetta !== true).map((m) => `The Podman machine ${m.Name ?? '(unnamed)'} runs without Rosetta, so amd64 containers run under qemu emulation: set rosetta = true under [machine] in containers.conf, then restart the machine.`);

const firstLine = (e: unknown) => ((e as { stderr?: string }).stderr || (e as Error).message || '').split('\n')[0]?.replace(/[\p{Cc}\p{Cf}]/gu, '?') ?? '';

// The facts from GitHub, and a warning for each read that failed: nothing it cannot read passes as safe.
function gather(repo: string, repository: RepositoryProvider): { facts: Facts; failed: string[] } {
  const failed: string[] = [];
  const read = <T,>(what: string, get: () => T, fallback: T): T => {
    try {
      return get();
    } catch (e) {
      failed.push(`Could not read ${what} of ${repo} (${firstLine(e)}): check it on GitHub.`);
      return fallback;
    }
  };
  const meta = read('the repository', () => repository.repository(repo), { admin: false, defaultBranch: '' });
  const rulesets = read('the rulesets', () => repository.rulesets(repo), []);
  const stable = read('the branch stable', () => repository.branchHead(repo, 'stable') !== null, true);
  const tag = read('the newest release', () => repository.latestRelease(repo) ?? undefined, undefined);
  return { facts: { repo, ...meta, rulesets, stable, tag }, failed };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) {
  const [repo, ...rest] = process.argv.slice(2);
  if (!repo || !REPO_NAME.test(repo) || rest.length) {
    console.error('usage: node warnings.mts <owner/repo>');
    process.exitCode = 2;
  } else {
    const hosts: string[] = [];
    let providers = { repository: 'github', issues: 'github' };
    try {
      const config = resolveConfig({ project: null, repo });
      providers = config.providers;
      hosts.push(...providerWarnings(config), ...sandboxWarnings(config));
    } catch (e) { hosts.push(`Could not read the providers of ${repo} (${firstLine(e)}): run cedarloom config show.`); }
    const bin = hostProgram('repository', providers.repository);
    if (!bin) {
      console.error(`${providers.repository} CLI is not in an absolute folder of PATH`);
      process.exitCode = 2;
    } else {
      const { facts, failed } = gather(repo, hosted(providers, runner({ program: bin, timeout: 60_000, maxBuffer: 1 << 20 })).repository);
      const machine: string[] = [];
      // shortcut: process.arch reads x64 for a Node.js that itself runs under Rosetta, which then skips the check.
      const podman = process.platform === 'darwin' && process.arch === 'arm64' ? program('podman') : undefined;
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
}

// The built-in sensitive paths of the watcher's merge (docs/watcher/follow-ups.md#sensitive-paths), and the child process and git helpers the watcher and hookFreeGit share.
import { execFileSync } from 'node:child_process';
import { ISSUE_PROVIDERS } from '../providers/issues/contract.mts';
import type { ProviderEnv } from '../core/registry.mts';
import { REPOSITORY_PROVIDERS } from '../providers/repository/contract.mts';

// Pull requests on these paths are the owner's to merge on GitHub, and the config's sensitivePaths add to the list and cannot shorten it: what runs in CI with its secrets (the workflows and actions, and Copilot's custom agents, whose MCP servers run there), what decides merges, access and the supply chain (rulesets, the settings, update and merge bots, CODEOWNERS in every place GitHub reads it, cedarloom.json and release-please's manifest, which every release pull request changes), orca.yaml, whose scripts run on the host, and CedarLoom's own merge gate and guard (the sensitive paths, green checks, trust, the config loader, the merge itself, the ready issues' trust and the ready check of their text, whose text counts and which is an agent's, whose review threads count as a bot's, and the guard hook with the config, hook manifests, plugin manifests, agent providers, accounts providers and Codex hook trust that switch it on), the sandbox providers with the session providers that apply them, the notify providers, which send to the user config's secret URLs, and the extension store and manifest validation, which fetch outside code onto the machine, so no pull request loosens them. Text agents only read, such as AGENTS.md, CLAUDE.md or docs/agents, and Dependabot's update settings merge on green.
export const OWNER_ONLY: string[] = ['.github/workflows', '.github/actions', '.github/rulesets', '.github/settings.yml', '.github/renovate.json', '.github/renovate.json5', '.github/renovate.jsonc', '.github/mergify.yml', '.github/mergify.yaml', '.github/.kodiak.toml', 'renovate.json', 'renovate.jsonc', 'renovate.json5', '.renovaterc', '.renovaterc.json', '.renovaterc.jsonc', '.renovaterc.json5', '.mergify.yml', '.mergify.yaml', '.mergify', '.kodiak.toml', '.github/agents', '.github/CODEOWNERS', '.gitlab-ci.yml', '.gitlab', '.gitea/workflows', '.gitea/actions', '.gitea/CODEOWNERS', '.forgejo/workflows', '.forgejo/actions', '.forgejo/CODEOWNERS', 'azure-pipelines.yml', 'azure-pipelines.yaml', '.azuredevops', 'CODEOWNERS', 'docs/CODEOWNERS', 'cedarloom.json', 'orca.yaml', '.release-please-manifest.json', 'plugins/cedarloom/core', 'plugins/cedarloom/extensions', 'plugins/cedarloom/watcher/policy.mts', 'plugins/cedarloom/watcher/owner-settings.mts', 'plugins/cedarloom/watcher/merge-checks.mts', 'plugins/cedarloom/watcher/merge.mts', 'plugins/cedarloom/watcher/precheck.mts', 'plugins/cedarloom/watcher/thread.mts', 'plugins/cedarloom/hooks/guard', 'plugins/cedarloom/hooks/hook-config.mts', 'plugins/cedarloom/hooks/claude-code.json', 'plugins/cedarloom/hooks/codex.json', 'plugins/cedarloom/hooks.json', 'plugins/cedarloom/opencode/plugin.json', 'plugins/cedarloom/hooks/antigravity.mts', 'plugins/cedarloom/hooks/opencode.mts', 'plugins/cedarloom/.claude-plugin/plugin.json', 'plugins/cedarloom/.codex-plugin/plugin.json', 'plugins/cedarloom/providers/accounts', 'plugins/cedarloom/providers/agent', 'plugins/cedarloom/providers/repository', 'plugins/cedarloom/providers/issues', 'plugins/cedarloom/providers/sandbox', 'plugins/cedarloom/providers/session', 'plugins/cedarloom/providers/notify', 'plugins/cedarloom/skills/workflow/scripts/threads.mts', 'plugins/cedarloom/skills/workflow/scripts/text.mts', 'plugins/cedarloom/watcher/watch.mts', 'plugins/cedarloom/watcher/cedarloom.mts', 'plugins/cedarloom/watcher/common.mts', 'plugins/cedarloom/watcher/starts.mts', 'plugins/cedarloom/watcher/ends.mts', 'plugins/cedarloom/watcher/red.mts', 'plugins/cedarloom/watcher/issues.mts', 'plugins/cedarloom/watcher/runs.mts', 'plugins/cedarloom/watcher/run-journal.mts', 'plugins/cedarloom/watcher/poll.mts', 'plugins/cedarloom/watcher/ready.mts', 'plugins/cedarloom/watcher/grade.mts', 'plugins/cedarloom/watcher/tasks.mts'];
// The paths that define a repository's CI checks: a pull request that changes them could make its own checks pass, so no check result
// takes one past the owner (watch.mts mergeHold); so do the dev container files, at any depth, which CI may build its checks in.
export const CHECK_DEFINITIONS: string[] = ['.github/workflows', '.github/actions', '.gitlab-ci.yml', '.gitlab', '.gitea/workflows', '.gitea/actions', '.forgejo/workflows', '.forgejo/actions', 'azure-pipelines.yml', 'azure-pipelines.yaml', '.azuredevops'];
export const CHECK_DEFINITION_NAMES: string[] = ['.devcontainer', '.devcontainer.json'];
// A path with one of these names as a segment is the owner's at any depth: agent settings, skills and subagents (hooks and shell lines in their front matter, scripts their settings run), OpenCode's plugins, tools and config, Gemini CLI's settings and commands, Antigravity's hooks and plugins, MCP servers, editor tasks, git hooks and containers run commands on the host, nested ones too, and .cedarloom holds a worker's result file.
export const OWNER_ONLY_NAMES: string[] = ['.cedarloom', '.claude', '.opencode', 'opencode.json', 'opencode.jsonc', '.gemini', '.agents', '.mcp.json', '.codex', '.cursor', '.vscode', '.husky', '.githooks', '.pre-commit-config.yaml', '.devcontainer', '.devcontainer.json'];

// Text of a file, a path, a remote or a program on its way to the terminal: a control or format character could rewrite the line or cut the message, so each becomes a ?, or what `to` gives.
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
export const escaped = (text: string, to: string | ((c: string) => string) = '?'): string => (typeof to === 'string' ? text.replace(CONTROL, to) : text.replace(CONTROL, to));
// JSON on its way to the terminal: JSON.stringify escapes U+0000 to U+001F in strings and leaves the rest of escaped()'s characters, which become \u escapes.
export const printableJson = (value: unknown, space?: number): string => JSON.stringify(value, null, space).replace(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => [...Array(c.length).keys()].map((i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, '0')}`).join(''));

// A plain branch name, safe as one argument and in a brief: no leading -, no .., not HEAD.
export const BRANCH = /^(?!-)(?!.*\.\.)(?!HEAD$)[A-Za-z0-9._/-]+$/;

// gh's wording for GitHub's rate limits: HTTP 429, or a 403 that names a primary or secondary limit. A permission 403 is no rate limit, and a looser match would catch a label or title.
export const RATE_LIMIT = /API rate limit (already )?exceeded|secondary rate limit|was submitted too quickly|HTTP 429/i;

// Started from a hook or `git rebase --exec`, these variables name another repository and carry that command's -c settings: neither reaches git here, and git fails instead of asking.
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
// The variables of each repository and issue provider's CLI by provider name (core/registry.mts ProviderEnv), and those of every
// provider that would point its CLI at another repository than the one named, as GH_REPO points gh.
export const PROVIDER_ENV: Record<string, ProviderEnv> = Object.fromEntries([...Object.entries(REPOSITORY_PROVIDERS), ...Object.entries(ISSUE_PROVIDERS)].map(([name, p]) => [name, p.env]));
const ELSEWHERE = new Set(Object.values(PROVIDER_ENV).flatMap((env) => env.repo));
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
// Sets key to value as the newest entry of map, dropping the oldest above 500.
// shortcut: a bound by count, about 4 entries per handled pull request in the watcher's maps; prune by pull request if its memory grows.
export const keep = <K, V>(map: Map<K, V>, key: K, value: V): V => {
  map.delete(key);
  map.set(key, value);
  for (const old of map.keys()) { if (map.size <= 500) break; map.delete(old); }
  return value;
};
// 64 MB: a thousand pull requests with their bodies do not fit Node's default of 1 MB. Two minutes by default: a stalled transfer or a prompt ssh waits at ends; SIGKILL, since a child that ignores SIGTERM would outlive the timeout. env adds to the child's environment.
// encoding 'buffer' gives the output as bytes, up to 128 MiB, past the 100 MiB GitHub takes in a file; input: the program's stdin.
export function sh(cwd: string, cmd: string, args: string[], timeout?: number, env?: Record<string, string>, encoding?: 'utf8', input?: string): string;
export function sh(cwd: string, cmd: string, args: string[], timeout: number | undefined, env: Record<string, string> | undefined, encoding: 'buffer', input?: string): Buffer;
export function sh(cwd: string, cmd: string, args: string[], timeout: number | undefined, env: Record<string, string> | undefined, encoding: 'utf8' | 'buffer', input?: string): string | Buffer;
export function sh(cwd: string, cmd: string, args: string[], timeout = 120_000, env: Record<string, string> = {}, encoding: 'utf8' | 'buffer' = 'utf8', input?: string): string | Buffer {
  return execFileSync(cmd, args, { cwd, env: { ...childEnv(), ...env }, encoding, ...(input === undefined ? { stdio: ['ignore', 'pipe', 'pipe'] } : { input: Buffer.from(input), stdio: ['pipe', 'pipe', 'pipe'] }), maxBuffer: encoding === 'buffer' ? 128 << 20 : 64 << 20, timeout, killSignal: 'SIGKILL' });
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

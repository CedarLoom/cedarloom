// The built-in sensitive paths of the watcher's merge (docs/watcher/follow-ups.md#sensitive-paths), and the child process and git helpers the watcher and hookFreeGit share.
import { execFileSync } from 'node:child_process';
import { ISSUE_PROVIDERS } from '../providers/issues/contract.mts';
import { REPOSITORY_PROVIDERS } from '../providers/repository/contract.mts';

// Pull requests on these paths are the owner's to merge on GitHub, and the config's sensitivePaths add to the list and cannot shorten it: what runs in CI with its secrets (the workflows and actions, and Copilot's custom agents, whose MCP servers run there), what decides merges, access and the supply chain (Dependabot, rulesets, the settings, update and merge bots, CODEOWNERS in every place GitHub reads it, cedarloom.json and release-please's manifest, which every release pull request changes), orca.yaml, whose scripts run on the host, and CedarLoom's own merge gate and guard (the sensitive paths, green checks, trust, the config loader, the merge itself, the ready issues' trust and the ready check of their text, whose text counts and which is an agent's, whose review threads count as a bot's, and the GitHub guard hook with the config, hook manifests, plugin manifests, agent providers and Codex hook trust that switch it on), the sandbox providers with the session providers that apply them, and the notify providers, which send to the user config's secret URLs, so no pull request loosens them. Text agents only read, such as AGENTS.md, CLAUDE.md or docs/agents, merges on green.
export const OWNER_ONLY = ['.github/workflows', '.github/actions', '.github/dependabot.yml', '.github/dependabot.yaml', '.github/rulesets', '.github/settings.yml', '.github/renovate.json', '.github/renovate.json5', '.github/renovate.jsonc', '.github/mergify.yml', '.github/mergify.yaml', '.github/.kodiak.toml', 'renovate.json', 'renovate.jsonc', 'renovate.json5', '.renovaterc', '.renovaterc.json', '.renovaterc.jsonc', '.renovaterc.json5', '.mergify.yml', '.mergify.yaml', '.mergify', '.kodiak.toml', '.github/agents', '.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS', 'cedarloom.json', 'orca.yaml', '.release-please-manifest.json', 'plugins/cedarloom/core', 'plugins/cedarloom/watcher/policy.mjs', 'plugins/cedarloom/watcher/merge-checks.mjs', 'plugins/cedarloom/watcher/merge.mjs', 'plugins/cedarloom/watcher/precheck.mjs', 'plugins/cedarloom/watcher/thread.mjs', 'plugins/cedarloom/hooks/github-guard', 'plugins/cedarloom/hooks/hook-config.mts', 'plugins/cedarloom/hooks/claude-code.json', 'plugins/cedarloom/hooks/codex.json', 'plugins/cedarloom/hooks.json', 'plugins/cedarloom/opencode/plugin.json', 'plugins/cedarloom/hooks/antigravity.mts', 'plugins/cedarloom/hooks/opencode.mts', 'plugins/cedarloom/.claude-plugin/plugin.json', 'plugins/cedarloom/.codex-plugin/plugin.json', 'plugins/cedarloom/providers/agent', 'plugins/cedarloom/providers/repository', 'plugins/cedarloom/providers/issues', 'plugins/cedarloom/providers/sandbox', 'plugins/cedarloom/providers/session', 'plugins/cedarloom/providers/notify', 'plugins/cedarloom/skills/workflow/scripts/threads.mts', 'plugins/cedarloom/skills/workflow/scripts/text.mts', 'plugins/cedarloom/watcher/watch.mts', 'plugins/cedarloom/watcher/cedarloom.mts', 'plugins/cedarloom/watcher/ready.mts'];
// A path with one of these names as a segment is the owner's at any depth: agent settings, skills and subagents (hooks and shell lines in their front matter, scripts their settings run), OpenCode's plugins, tools and config, Gemini CLI's settings and commands, Antigravity's hooks and plugins, MCP servers, editor tasks, git hooks and containers run commands on the host, nested ones too, and .cedarloom holds a worker's result file.
export const OWNER_ONLY_NAMES = ['.cedarloom', '.claude', '.opencode', 'opencode.json', 'opencode.jsonc', '.gemini', '.agents', '.mcp.json', '.codex', '.cursor', '.vscode', '.husky', '.githooks', '.pre-commit-config.yaml', '.devcontainer', '.devcontainer.json'];

// Text of a file, a path, a remote or a program on its way to the terminal: a control or format character could rewrite the line or cut the message, so each becomes a ?, or what `to` gives.
export const escaped = (text, to = '?') => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, to);

// A plain branch name, safe as one argument and in a brief: no leading -, no .., not HEAD.
export const BRANCH = /^(?!-)(?!.*\.\.)(?!HEAD$)[A-Za-z0-9._/-]+$/;

// gh's wording for GitHub's rate limits: HTTP 429, or a 403 that names a primary or secondary limit. A permission 403 is no rate limit, and a looser match would catch a label or title.
export const RATE_LIMIT = /API rate limit (already )?exceeded|secondary rate limit|was submitted too quickly|HTTP 429/i;

// Started from a hook or `git rebase --exec`, these variables name another repository and carry that command's -c settings: neither reaches git here, and git fails instead of asking.
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
// The variables of each repository and issue provider's CLI by provider name (core/registry.mts ProviderEnv), and those of every
// provider that would point its CLI at another repository than the one named, as GH_REPO points gh.
export const PROVIDER_ENV = Object.fromEntries([...Object.entries(REPOSITORY_PROVIDERS), ...Object.entries(ISSUE_PROVIDERS)].map(([name, p]) => [name, p.env]));
const ELSEWHERE = new Set(Object.values(PROVIDER_ENV).flatMap((env) => env.repo));
export const childEnv = () => {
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
export const watcherEnv = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !ELSEWHERE.has(k) && !REPO_VARS.test(k))), GIT_TERMINAL_PROMPT: '0' });
// Sets key to value as the newest entry of map, dropping the oldest above 500.
// shortcut: a bound by count, about 4 entries per handled pull request in the watcher's maps; prune by pull request if its memory grows.
export const keep = (map, key, value) => {
  map.delete(key);
  map.set(key, value);
  for (const old of map.keys()) { if (map.size <= 500) break; map.delete(old); }
  return value;
};
// 64 MB: a thousand pull requests with their bodies do not fit Node's default of 1 MB. Two minutes by default: a stalled transfer or a prompt ssh waits at ends; SIGKILL, since a child that ignores SIGTERM would outlive the timeout. env adds to the child's environment.
export const sh = (cwd, cmd, args, timeout = 120_000, env = {}) => execFileSync(cmd, args, { cwd, env: { ...childEnv(), ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20, timeout, killSignal: 'SIGKILL' });

const LOCAL = 'origin is a local path or a file: URL: gh would list the repository of the same path on its own host';
// { host, scp } of an origin URL: the host of a URL with a scheme, or the name before the colon of [user@]host:path. Only a URL that every reader splits the same way gives a host: user text that holds @ / ? # \ or a space, where git, curl and a browser disagree, gives none, and neither does a local path. No error holds the URL, which can carry a credential.
function hostOf(url) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    const host = /^(?!file:)[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#\\\s]*@)?([a-z0-9._-]+)(?::\d*)?(?:[/?#]|$)/i.exec(url)?.[1];
    if (!host) throw new Error(/^file:/i.test(url) ? LOCAL : "origin's URL names no host that can be compared with the one gh asks");
    return { host: host.toLowerCase(), scp: false };
  }
  // A drive letter is a local path on Windows.
  const host = /^[a-z]:[\\/]/i.test(url) ? null : /^(?:[^@/:\\\s]+@)?([a-z0-9][a-z0-9._-]*):/i.exec(url)?.[1];
  if (!host) throw new Error(LOCAL);
  return { host: host.toLowerCase(), scp: true };
}

// The owner/repo an origin URL names on the host gh asks (github.com, or the host GH_HOST names): for an origin on another host gh would list the repository of the same path there.
export const repoOf = (url, env = process.env) => {
  const repo = /[:/]([A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(url)?.[1];
  if (!repo || /\/\.\.?$/.test(repo)) throw new Error("origin's URL names no repository as owner/repo");
  const { host, scp } = hostOf(url), gh = (env.GH_HOST || 'github.com').toLowerCase();
  // An alias of ~/.ssh/config names no host: a name without a dot, or gh's host, a hyphen and a suffix without one (github.com-work).
  const alias = scp && !(host.startsWith(`${gh}-`) ? host.slice(gh.length) : host).includes('.');
  // ssh.github.com is github.com's ssh endpoint on port 443.
  if (!alias && host !== gh && !(gh === 'github.com' && host === 'ssh.github.com')) throw new Error(`origin's URL names the host ${host}, and gh asks ${gh}: set GH_HOST for an origin on another host`);
  return repo;
};

// -z prints the scope, then the key, a line break and the value of each setting: [scope, key, value] each.
export const settings = (output) => output.split('\0').flatMap((entry, i, all) => (i % 2 ? [[all[i - 1], ...entry.split(/\n(.*)/s)]] : []));
export const OWN = ['local', 'worktree'];
// A subsection can hold a URL with a token in it, so only the section and the name are shown.
export const redacted = (key) => escaped(key.replace(/^([^.]+)\..+\.([^.]+)$/s, '$1.*.$2'));
// A setting that makes a remote a promisor, at any scope and under any remote name: some git releases run its lazy fetch in spite of GIT_NO_LAZY_FETCH.
const PROMISOR = /^(?:remote\.(.+)\.(?:promisor|partialclonefilter)|extensions\.partialclone)$/is;
export const partialClone = (found) => found.some(([, key]) => PROMISOR.test(key));

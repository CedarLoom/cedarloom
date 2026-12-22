// What a plain or terminal worker's agent starts with: the plugin folders it loads, the account it runs on, a Claude Code worker's
// settings file, and the refusals of an agent that would run without the CedarLoom hooks or on too old a CLI.
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { ACCOUNT_ID, type AccountProviderName } from '@cedarloom/contracts/accounts';
import type { SandboxProvider, Tokens } from '@cedarloom/contracts/sandbox';
import { agent } from '@cedarloom/hosts/agent/contract';
import { hostPlugin } from '@cedarloom/hosts/agent/installs';
import type { Agent, Worker } from '@cedarloom/hosts/registry';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { claudeDependencyPluginDirs } from '@cedarloom/shared/skills';
import { accountsProvider } from '../accounts/registry.mts';
import { tokenEnv } from '../sandbox/srt.mts';
import { ENV_FILE, pinEnv } from './pinned-env.mts';
import { PLUGIN_LIST_MS, refusal, refuseUnloaded, withoutClaudeConfigDir, workerEnv, workerSettings, type WorkerAccount } from './worker.mts';

// The time both claude plugin lists of a sandboxed start get together (start.mts VERSION_MS counts it in).
const PLUGINS_MS = 20_000;

// The plugin folder paths of a --plugins value, a JSON list of absolute folder paths; none when it is not given.
export function pluginsOf(given: string | undefined): string[] {
  if (given === undefined) return [];
  let list: unknown;
  try { list = JSON.parse(given); } catch { list = null; }
  if (
    !Array.isArray(list)
    || list.some((p) =>
      typeof p !== 'string'
      || !isAbsolute(p)
      || p.endsWith('/')
      || p.endsWith('\\')
      || resolve(p) === sep
      || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(p)
      || p.split(/[\\/]/).some((part) => part === '.' || part === '..'))
  ) {
    throw new Error('usage: --plugins must be a JSON list of absolute plugin folder paths');
  }
  return list as string[];
}

// Verifies each folder path from --plugins is an existing non-symlink directory (not filesystem root) and resolves its real path.
export function pluginDirs(plugins: string[], boxName?: string): string[] {
  const dirs: string[] = [];
  const seen = new Set<string>();
  for (const p of plugins) {
    let realPath: string | null = null;
    try {
      const normalized = isAbsolute(p) ? resolve(p) : '';
      if (normalized && normalized !== sep) {
        const st = lstatSync(normalized);
        if (st.isDirectory()) {
          const resolved = realpathSync(normalized);
          if (resolved !== sep) realPath = resolved;
        }
      }
    } catch { /* missing or unreadable: refused below */ }
    if (!realPath) {
      if (boxName) throw refusal(`refused start: ${boxName}: plugin folder ${p} is not an existing directory`);
      throw new Error(`--plugins folder ${p} is not an existing directory`);
    }
    if (!seen.has(realPath)) {
      seen.add(realPath);
      dirs.push(realPath);
    }
  }
  return dirs;
}

// Checks the optional --account and --accounts-provider options, which go together: valid for Claude Code under sandbox none only,
// an account id and an accounts provider that wraps commands. The provider's wrap checks the id further at the launch (wrapped).
export function accountOf(worker: Worker, value: string | undefined, providerName: string | undefined, boxName = 'none'): WorkerAccount | undefined {
  if (value === undefined && providerName === undefined) return undefined;
  if (value === undefined || providerName === undefined) throw new Error('usage: --account and --accounts-provider go together');
  if (worker.agent !== 'claude') throw new Error('usage: --account is for claude only');
  if (boxName !== 'none') throw new Error(`usage: --account requires --sandbox none, not ${boxName}`);
  if (!ACCOUNT_ID.test(value)) throw new Error('usage: --account must be an account id of letters, digits, ., _, : and -');
  if (!accountsProvider(providerName as AccountProviderName).wrap) throw new Error(`usage: accounts provider ${providerName} wraps no command`);
  workerPlugin('claude');
  return { id: value, provider: providerName as AccountProviderName };
}

// The plugin folder a worker of agent loads where the provider passes one (a sandbox, or a Claude Code account): its host's bundle,
// refused when that host has no install of the plugin.
export function workerPlugin(agent: Agent): string {
  const folder = hostPlugin(agent);
  if (!folder) throw refusal(`refused start: the plugin is not installed for ${agent} at this version: cedarloom setup installs it`);
  return folder;
}

/** The folders a Claude Code worker loads with --plugin-dir: those of extension agent plugins (dirs) and, on an account or in a sandbox,
 * which read none of the user's installs, CedarLoom's own (plugin) and its dependencies', which a sandbox's dirs hold (sandboxOf). */
export const pluginFolders = (plugin: string, dirs: string[], account: WorkerAccount | undefined, boxed: boolean) =>
  boxed ? [plugin, ...dirs] : account ? [...new Set([plugin, ...claudeDependencyPluginDirs(), ...dirs])] : dirs;

/** Writes a Claude Code worker's settings (workerSettings, with more over them, and the pinned environment, pinEnv) to file and
 * refuses a start that would not load CedarLoom with them (refuseUnloaded). Both listings together keep to the time of one. Returns
 * the line that names the variables pinned, null where no project file sets one. */
export function prepareClaude(worktree: string, file: string, folders: string[], account: WorkerAccount | undefined, box: { name: string; tokens: Tokens } | undefined, reads: string[], more: object = {}) {
  const boxed = box !== undefined;
  const ms = boxed ? PLUGINS_MS : PLUGIN_LIST_MS, until = Date.now() + ms;
  const env = account ? withoutClaudeConfigDir(workerEnv()) : workerEnv();
  // A sandbox's run sets the tokens: a project's value over one refuses the start, not the run.
  const pinned = pinEnv(worktree, box ? { ...env, ...tokenEnv(env, box.tokens) } : env, { envFile: join(dirname(file), ENV_FILE), user: !boxed && !account, elsewhere: account !== undefined, boxed, srt: box?.name === 'srt' });
  writeFileSync(file, `${JSON.stringify({ ...workerSettings(worktree, [], ms, account, reads), ...more, env: pinned.env }, null, 2)}\n`);
  refuseUnloaded(worktree, file, folders, { account, boxed, ms: Math.max(1, until - Date.now()) });
  return pinned.note;
}

// A worker its agent would run without the CedarLoom hooks, the guard among them, is refused. An Antigravity worker in a sandbox does not
// read the machine's plugins: the container mounts CedarLoom as its own.
export function refuseHooksOff(worker: Worker, box = 'none') {
  if (worker.agent === 'antigravity' && box !== 'none') return;
  try { agent(worker.agent).refuseHooksOff?.(); } catch (e) { throw refusal(`refused start: ${(e as Error).message}, then restart the watcher`); }
}

// A Claude Code below the plugin's Claude Code minimum (release.json claudeCode, as engines.claude-code of its Claude Code manifest) stalls subagents, and its -p stops before resuming a session of another
// account, as the one resume of run may be after an account switch. An unreadable version refuses too.
export function refuseOldClaude(cli: string, worker: Worker, dir: string, ms = 20_000) {
  if (worker.agent !== 'claude') return;
  const version = (text: string) => /(\d+)\.(\d+)\.(\d+)/.exec(text)?.slice(1).map(Number);
  const release = JSON.parse(readFileSync(join(PLUGIN, 'release.json'), 'utf8')) as { claudeCode?: unknown };
  const min = version(String(release.claudeCode ?? ''));
  if (!min) throw new Error('the plugin\'s release.json names no Claude Code minimum in claudeCode');
  const probe = spawnSync(cli, ['--version'], { cwd: dir, env: workerEnv(), encoding: 'utf8', timeout: ms, killSignal: 'SIGKILL', windowsHide: true });
  if (probe.error) throw probe.error;
  const have = probe.status === 0 ? version(probe.stdout) : undefined;
  const below = !have || ((have[0] ?? 0) - (min[0] ?? 0) || (have[1] ?? 0) - (min[1] ?? 0) || (have[2] ?? 0) - (min[2] ?? 0)) < 0;
  if (below) throw refusal(`refused start: claude --version prints ${have ? have.join('.') : 'no version'}, and a worker needs Claude Code ${min.join('.')} or later: run claude update, then restart the watcher`);
}

// Codex's and Antigravity's own sandboxes do not start in a container, which holds the worker instead: there each runs without one,
// in auto too, so no probe of the host's agy holds it.
export const inBox = (worker: Worker, box: SandboxProvider | undefined): Worker => box?.engine && worker.agent !== 'claude' ? { ...worker, mode: 'bypassPermissions' } : worker;

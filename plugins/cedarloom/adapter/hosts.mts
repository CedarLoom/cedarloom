// The hosts a worker runs on and the command line of each one's CLI (docs/runtime-adapters.md#command): every adapter checks its
// --host, --permission-mode, --model and --effort here.
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { HOSTS, type Host } from '../watcher/host-usage.mts';
import { CODEX_EFFORTS, EFFORTS, LOW, MODELS, VENDOR_MODEL, WORKER_MODES } from '../skills/workflow/config.mts';

export type { Host };
export type Worker = { host: Host; mode?: string; model?: string; effort?: string };

// The config loader's workerPermissionMode values, models and efforts check every start. Codex and Antigravity run a worker unattended
// in auto and bypassPermissions only.
const UNATTENDED = ['auto', 'bypassPermissions'];
// The CLI each host runs.
export const PROGRAMS: Record<Host, string> = { claude: 'claude', codex: 'codex', antigravity: 'agy' };

// Whether host can run a worker in workerPermissionMode mode; a config host outside HOSTS (OpenCode) runs none.
export const runs = (host: string, mode: string) => host === 'claude' || (HOSTS.includes(host as Host) && UNATTENDED.includes(mode));

// The worker an adapter's start options name; throws a usage error for a value its host does not take.
export function workerOf(values: { host?: string | undefined; 'permission-mode'?: string | undefined; model?: string | undefined; effort?: string | undefined }): Worker {
  const { host, 'permission-mode': mode, model, effort } = values;
  if (!HOSTS.includes(host as Host)) throw new Error(`usage: --host must be one of ${HOSTS.join(', ')}`);
  const h = host as Host;
  if (mode !== undefined && !(WORKER_MODES.includes(mode) && runs(h, mode))) throw new Error(`usage: --permission-mode must be one of ${(h === 'claude' ? WORKER_MODES : UNATTENDED).join(', ')} for ${h}`);
  if (model !== undefined && !(h === 'claude' ? MODELS.includes(model) : VENDOR_MODEL.test(model))) throw new Error(`usage: --model must be ${h === 'claude' ? `one of ${MODELS.join(', ')}` : 'a model name of letters, digits, ., _, : and -'} for ${h}`);
  if (model !== undefined && h === 'antigravity' && LOW.test(model)) throw new Error('usage: --model names an effort below medium');
  if (effort !== undefined && h === 'antigravity') throw new Error('usage: --effort is for claude and codex: an Antigravity model name holds its effort');
  if (effort !== undefined && !(h === 'claude' ? EFFORTS : CODEX_EFFORTS).includes(effort)) throw new Error(`usage: --effort must be one of ${(h === 'claude' ? EFFORTS : CODEX_EFFORTS).join(', ')} for ${h}`);
  return { host: h, ...(mode === undefined ? {} : { mode }), ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
}

// The CLI's own options for the worker's mode, model and effort.
export function flags({ host, mode, model, effort }: Worker): string[] {
  if (host === 'claude') return [...(mode === undefined ? [] : ['--permission-mode', mode]), ...(model === undefined ? [] : ['--model', model]), ...(effort === undefined ? [] : ['--effort', effort])];
  if (host === 'codex') {
    return [
      // auto: Codex's auto-reviewer answers approvals in the workspace-write sandbox, with the network a push and gh need.
      ...(mode === 'auto' ? ['--approve-for-me', '-c', 'sandbox_workspace_write.network_access=true'] : mode === 'bypassPermissions' ? ['--dangerously-bypass-approvals-and-sandbox'] : []),
      // Codex skips an enabled plugin hook once its plugin's files changed since the user last trusted it, the GitHub guard too, and runs the call anyway.
      '--dangerously-bypass-hook-trust',
      ...(model === undefined ? [] : ['-m', model]), ...(effort === undefined ? [] : ['-c', `model_reasoning_effort="${effort}"`]),
    ];
  }
  return [...(mode === 'auto' ? ['--mode', 'auto'] : mode === 'bypassPermissions' ? ['--dangerously-skip-permissions'] : []), ...(model === undefined ? [] : ['--model', model])];
}

// The entries of a checkout's .codex that can name hooks for Codex or turn its hooks off.
const CODEX_HOOK_FILES = ['hooks.json', 'hooks', 'config.toml'];

// With --dangerously-bypass-hook-trust, Codex would also run hooks the branch itself carries, unreviewed and outside its sandbox, and
// in a linked worktree those of the main checkout too; without it, a project config.toml can turn the CedarLoom hooks off. So a Codex
// worker does not start where either one's .codex is no folder or holds anything that can name hooks. Nothing is read: a config's text
// can hide a key in escapes, and a link could point anywhere.
// branch: the branch's worktree, or, where the runtime makes the worktree itself, its commit and a lister that prints git ls-tree -z
// of a tree-ish. Tree names compare case-folded, and any non-ASCII name in .codex refuses, since macOS checks out names that differ
// in case or by a ligature (conﬁg.toml) as one. main: the main checkout, the folder that holds the repository's common git folder.
export function refuseBranchHooks(w: Worker, branch: string | { commit: string; lsTree: (tree: string) => string }, main: string) {
  if (w.host !== 'codex') return;
  const there = (path: string) => { try { lstatSync(path); return true; } catch { return false; } };
  const holds = (checkout: string) => {
    const dir = join(checkout, '.codex');
    return there(dir) && (!lstatSync(dir).isDirectory() || CODEX_HOOK_FILES.some((name) => there(join(dir, name))));
  };
  const inTree = ({ commit, lsTree }: { commit: string; lsTree: (tree: string) => string }) => {
    // Each entry of ls-tree -z: "<mode> <type> <object>\t<name>".
    const entries = (tree: string) => lsTree(tree).split('\0').filter(Boolean).map((entry) => {
      const [meta = '', name = ''] = entry.split('\t');
      const [, type, object = ''] = meta.split(' ');
      return { type, object, name: name.toUpperCase().toLowerCase() };
    });
    return entries(commit).some((e) => e.name === '.codex' && (e.type !== 'tree' || entries(e.object).some((c) => CODEX_HOOK_FILES.includes(c.name) || /[^\x20-\x7e]/.test(c.name))));
  };
  for (const [has, what] of [[typeof branch === 'string' ? holds(branch) : inTree(branch), 'the branch'], [holds(main), 'the main checkout']] as const) {
    if (has) throw new Error(`${what} has a .codex that is no folder, or .codex/hooks.json, .codex/hooks or .codex/config.toml, which could run hooks unreviewed in a Codex worker or turn its CedarLoom hooks off: start it on another host`);
  }
}

// The worker's first prompt from text: Codex's workspace-write sandbox keeps a linked worktree's git folder read-only, and its
// auto-reviewer approves a git write only when the worker asks for escalated permissions.
export const prompt = (host: Host, text: string) => (host === 'codex' ? `${text}\n\nIf the sandbox refuses a git command that writes (add, commit, push), as it keeps this worktree's git folder read-only, rerun it with escalated permissions.` : text);

// The arguments after the host's program for a worker that starts on text: print runs one turn, writes JSON with its usage to stdout
// and ends; session stays open for a person to watch and answer. extra: further Claude Code options (--settings, --resume).
export function args(w: Worker, how: 'print' | 'session', text: string, extra: string[] = []): string[] {
  const first = prompt(w.host, text);
  if (w.host === 'claude') return [...(how === 'print' ? ['-p', '--output-format', 'json'] : []), ...flags(w), ...extra, first];
  if (w.host === 'codex') return [...(how === 'print' ? ['exec', '--json'] : []), ...flags(w), first];
  // agy's -p takes the prompt as its value.
  return [...(how === 'print' ? ['--output-format', 'json'] : []), ...flags(w), how === 'print' ? '-p' : '-i', first];
}

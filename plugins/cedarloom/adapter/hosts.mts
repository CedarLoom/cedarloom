// The hosts a worker runs on and the command line of each one's CLI (docs/runtime-adapters.md#command): every adapter checks its
// --host, --permission-mode, --model and --effort here.
import { HOSTS, type Host } from '../skills/coordinate/host-usage.mts';

export type { Host };
export type Worker = { host: Host; mode?: string; model?: string; effort?: string };

// Claude Code's permission modes (https://code.claude.com/docs/en/permission-modes) without plan, which does no work headless; the
// config loader allows them for workerPermissionMode. Codex and Antigravity run a worker unattended in auto and bypassPermissions only.
export const MODES = ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'];
export const UNATTENDED = ['auto', 'bypassPermissions'];
// The models and efforts the config loader allows for a role on each host: a Claude alias, else the host's model name.
const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const CODEX_EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh'];
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
// The CLI each host runs.
export const PROGRAMS: Record<Host, string> = { claude: 'claude', codex: 'codex', antigravity: 'agy' };

// Whether host can run a worker in workerPermissionMode mode.
export const runs = (host: Host, mode: string) => host === 'claude' || UNATTENDED.includes(mode);

// The worker an adapter's start options name; throws a usage error for a value its host does not take.
export function workerOf(values: { host?: string | undefined; 'permission-mode'?: string | undefined; model?: string | undefined; effort?: string | undefined }): Worker {
  const { host, 'permission-mode': mode, model, effort } = values;
  if (!HOSTS.includes(host as Host)) throw new Error(`usage: --host must be one of ${HOSTS.join(', ')}`);
  const h = host as Host;
  if (mode !== undefined && !(MODES.includes(mode) && runs(h, mode))) throw new Error(`usage: --permission-mode must be one of ${(h === 'claude' ? MODES : UNATTENDED).join(', ')} for ${h}`);
  if (model !== undefined && !(h === 'claude' ? MODELS.includes(model) : MODEL.test(model))) throw new Error(`usage: --model must be ${h === 'claude' ? `one of ${MODELS.join(', ')}` : 'a model name of letters, digits, ., _, : and -'} for ${h}`);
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
      // Codex skips an enabled hook whose file changed since the user last trusted it, the GitHub guard too, and runs the call anyway.
      '--dangerously-bypass-hook-trust',
      ...(model === undefined ? [] : ['-m', model]), ...(effort === undefined ? [] : ['-c', `model_reasoning_effort="${effort}"`]),
    ];
  }
  return [...(mode === 'auto' ? ['--mode', 'auto'] : mode === 'bypassPermissions' ? ['--dangerously-skip-permissions'] : []), ...(model === undefined ? [] : ['--model', model])];
}

// The arguments after the host's program for a worker that starts on prompt: print runs one turn and ends, session stays open for a
// person to watch and answer. extra: options of Claude Code's session (its --settings).
export function args(w: Worker, how: 'print' | 'session', prompt: string, extra: string[] = []): string[] {
  if (w.host === 'claude') return [...(how === 'print' ? ['-p'] : []), ...flags(w), ...extra, prompt];
  if (w.host === 'codex') return [...(how === 'print' ? ['exec'] : []), ...flags(w), prompt];
  return [...flags(w), how === 'print' ? '-p' : '-i', prompt];
}

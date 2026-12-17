// The agent provider of Claude Code (contract.mts): its models, efforts and permission modes, its worker's command line, its
// usage-limit end and its signed-in usage reader through Claude Code's get_usage control request.
import { program } from '../../core/git.mts';
import type { Account, AgentUsage, Window, Windows, Worker, WorkerProvider } from './contract.mts';
import { converse, iso, isObject, lastJson, nextClock, percent, reading, text, unknown } from './usage.mts';

// Rank for "never lower": the model first, then the effort. An effort below medium is refused on every agent.
export const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];
export const EFFORTS = ['medium', 'high', 'xhigh', 'max'];
export const rank = (c: { model: string; effort?: string | undefined }) => MODELS.indexOf(c.model) * EFFORTS.length + EFFORTS.indexOf(c.effort ?? '');
// Claude Code's permission modes (https://code.claude.com/docs/en/permission-modes) without plan, which does no work headless; the
// session providers accept the same list.
export const WORKER_MODES = ['default', 'acceptEdits', 'auto', 'dontAsk', 'bypassPermissions'];

const flags = ({ mode, model, effort }: Worker) => [...(mode === undefined ? [] : ['--permission-mode', mode]), ...(model === undefined ? [] : ['--model', model]), ...(effort === undefined ? [] : ['--effort', effort])];

// The answer of Claude Code's get_usage control request: the signed-in account's plan rate limits, the windows the status line
// shows as rate_limits. A weekly_scoped limit is the 7-day window of its model.
export function parseClaudeUsage(answer: unknown): Account {
  const limits = isObject(answer) && answer['rate_limits_available'] === true ? answer['rate_limits'] : undefined;
  if (!isObject(limits)) throw new Error('claude has no plan rate limits for the signed-in account');
  const window = (w: unknown, key: string): Window | null => {
    if (w === undefined || w === null) return null;
    if (!isObject(w) || !percent(w[key])) throw new Error('claude sent a window without a percentage');
    return { pct: w[key], resetsAt: iso(w['resets_at'], 'claude') };
  };
  const models: Record<string, Windows> = {};
  for (const l of Array.isArray(limits['limits']) ? limits['limits'] : []) {
    // A limit scoped to a surface rather than a model is no model's window.
    if (!isObject(l) || l['kind'] !== 'weekly_scoped' || !isObject(l['scope']) || !isObject(l['scope']['model'])) continue;
    const model = l['scope']['model']['display_name'];
    if (typeof model !== 'string' || !model) throw new Error('claude sent a model window without a name');
    models[model.toLowerCase()] = { five: null, seven: window(l, 'percent') };
  }
  const five = window(limits['five_hour'], 'utilization'), seven = window(limits['seven_day'], 'utilization');
  return { agent: 'claude', id: 'signed-in', active: true, disabled: false, status: five && seven ? 'ok' : 'no_data', age: 0, five, seven, models };
}

// A Claude Code session that reads only the user's settings, runs no hook, MCP server or model turn and keeps no transcript answers
// the get_usage control request. It gets the whole environment, as the workers do, so it reads the sign-in they use.
const USAGE_ARGS = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--setting-sources', 'user', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}'];
const claudeUsage = (file: string) => converse(file, USAGE_ARGS, process.env, 'claude', { type: 'control_request', request_id: 'usage', request: { subtype: 'get_usage', skip_behaviors: true } }, (message) => {
  const response = message['type'] === 'control_response' && isObject(message['response']) && message['response']['request_id'] === 'usage' ? message['response'] : undefined;
  if (!response) return undefined;
  if (response['subtype'] !== 'success') throw new Error('claude refused the usage read');
  return response['response'] ?? null;
});

async function readUsage(): Promise<AgentUsage> {
  const file = program('claude');
  return file ? reading('claude', 'claude get_usage', async () => [parseClaudeUsage(await claudeUsage(file))]) : unknown('claude', 'claude get_usage', 'claude is not on PATH');
}

export const claude = {
  program: 'claude',
  token: { key: 'claudeToken', env: 'CLAUDE_CODE_OAUTH_TOKEN' },
  flags,
  args: (w, how, text, extra = []) => [...(how === 'print' ? ['-p', '--output-format', 'json'] : []), ...flags(w), ...extra, text],
  // Read-only by its tools: it reads, greps and globs, and starts no MCP server, whose tools --tools does not cover.
  reviewRun: (model, effort) => ['claude', '-p', '--output-format', 'json', '--strict-mcp-config', '--tools', 'Read,Grep,Glob', ...flags({ agent: 'claude', model, ...(effort === undefined ? {} : { effort }) })],
  // The text of its last result object that is no error.
  reviewAnswer: (output) => {
    const r = lastJson(output, (v) => v['type'] === 'result');
    return r?.['is_error'] !== true && typeof r?.['result'] === 'string' ? r['result'] : null;
  },
  prompt: (text) => text,
  // The last result object, with is_error and "You've hit your [session|weekly|usage|<model>] limit · resets 2pm" (or "3:45pm", "Mon
  // 12:00am"); a spend or credit limit is none. Only this error record counts, never the model's own text. A time zone name after the
  // time other than this machine's gives no reset, which the watcher then takes from elsewhere.
  limitOf: (output, at) => {
    const r = lastJson(output, (v) => v['type'] === 'result');
    const said = r?.['is_error'] === true ? text(r['result']) : '';
    if (!/^You['’]ve hit your (?:(?:session|weekly|usage|opus|sonnet|haiku|fable) )?limit\b/i.test(said)) return null;
    const m = /\bresets (?:(Sun|Mon|Tue|Wed|Thu|Fri|Sat) )?(\d{1,2})(?::(\d{2}))?\s?(am|pm)\b(?:\s*\(([^)]+)\))?/i.exec(said);
    const local = !m?.[5] || m[5] === Intl.DateTimeFormat().resolvedOptions().timeZone;
    return { resetsAt: m && local ? nextClock(at, Number(m[2]), Number(m[3] ?? 0), m[4] as string, m[1]) : null };
  },
  readUsage,
  // A branch's hooks refuse a Codex worker only.
  refuseBranchHooks: () => {},
} satisfies WorkerProvider;

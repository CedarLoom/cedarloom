// The agent provider of Claude Code (contract.mts): its worker's command line, its
// usage-limit end and its signed-in usage reader through Claude Code's get_usage control request.
import { claude as host, MODELS } from '../claude.mts';
import { program } from '@cedarloom/shared/git';
import type { Account, AgentUsage, Window, Windows, WorkerProvider } from './contract.mts';
import type { Worker } from '../registry.mts';
import { boundedReset, converse, iso, lastJson, MONTHS, nextClock, percent, reading, SESSION_ID, text, TEXT_PREFIX, toolCall, unknown } from './usage.mts';
import { isObject } from '@cedarloom/shared/is-object';

const flags = ({ mode, model, effort }: Worker) => [...(mode === undefined ? [] : ['--permission-mode', mode]), ...(model === undefined ? [] : ['--model', model]), ...(effort === undefined ? [] : ['--effort', effort])];

// The answer of Claude Code's get_usage control request: the signed-in account's plan rate limits, the windows the status line
// shows as rate_limits. A weekly_scoped limit is the 7-day window of its model.
function parseClaudeUsage(answer: unknown): Account {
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

// Shared usage-limit patterns: "You've hit your [session|weekly|usage|5-hour|<model>] limit · resets 2pm" (or "3:45pm", "Mon 12:00am",
// "Dec 21 at 9am", "Jan 4, 2027 at 9am"); a spend or credit limit is none. A time zone name after the time other than this machine's gives no reset.
const LIMIT = new RegExp(`You['’]ve\\s+hit\\s+your\\s+(?:(?:session|weekly|usage|5-hour|${MODELS.join('|')})\\s+)?limit\\b`, 'i');
const ANCHORED_LIMIT = new RegExp(`^${LIMIT.source}`, 'i');
const TEXT_LIMIT = new RegExp(`${TEXT_PREFIX}${LIMIT.source}`, 'gi');
const RESETS = new RegExp(`\\bresets\\s+(?:(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\\s+|(${MONTHS.join('|')})\\s+(\\d{1,2})(?:,\\s+(\\d{4}))?\\s+at\\s+)?(\\d{1,2})(?::(\\d{2}))?\\s?(am|pm)\\b(?:\\s*\\(([^)]+)\\))?`, 'i');

// The time a RESETS match names: the next one after at; a date without a year lies in this year, or in the next where
// this year's has passed.
function resetTime(m: RegExpExecArray, at: number): number | null {
  const [, day, month, date, named, hour, minute = '0', half] = m;
  const after = (from: number) => nextClock(from, Number(hour), Number(minute), half as string, day);
  if (month === undefined) return after(at);
  const on = (year: number) => after(new Date(year, MONTHS.indexOf(month.toLowerCase()), Number(date)).getTime() - 1);
  if (named !== undefined) return on(Number(named));
  const year = new Date(at).getFullYear(), here = on(year);
  return here !== null && here <= at ? on(year + 1) : here;
}

function limitMessage(said: string, at: number, anchored: boolean): { resetsAt: number | null } | null {
  let index = -1;
  if (anchored) {
    if (!ANCHORED_LIMIT.test(said)) return null;
    index = 0;
  } else {
    for (const hit of said.matchAll(TEXT_LIMIT)) index = hit.index;
    if (index < 0) return null;
  }
  const m = RESETS.exec(said.slice(index));
  const local = !m?.[8] || m[8] === Intl.DateTimeFormat().resolvedOptions().timeZone;
  const parsed = m && local ? resetTime(m, at) : null;
  return { resetsAt: boundedReset(parsed, at) };
}

// One entry per run in output, from its last result object: a run prints one more, with the next result_index, for each turn a finished
// background task starts (https://code.claude.com/docs/en/headless).
type ResultObject = { type?: unknown; result_index?: unknown; session_id?: unknown; subagent_stats?: { killed?: { system?: unknown } } } | null;
function turns(output: string) {
  const runs: { session: string | null; stopped: boolean }[] = [];
  for (const line of output.split('\n')) {
    let v: ResultObject;
    try { v = JSON.parse(line) as ResultObject; } catch { continue; }
    if (v?.type !== 'result') continue;
    if (Number(v.result_index) > 0) runs.pop();
    // Only a session id of Claude Code's form reaches --resume: the worker's output names it.
    runs.push({ session: typeof v.session_id === 'string' && SESSION_ID.test(v.session_id) ? v.session_id : null, stopped: Number(v.subagent_stats?.killed?.system) > 0 });
  }
  return runs;
}

// The text and tool calls of an assistant message, a subagent's too, and the error a run ended with; its result repeats the last message.
function said(event: Record<string, unknown>): string[] {
  if (event['type'] === 'result') return event['is_error'] === true ? [text(event['result']), ...(Array.isArray(event['errors']) ? event['errors'].map(text) : [])] : [];
  const content = event['type'] === 'assistant' && isObject(event['message']) ? event['message']['content'] : undefined;
  return (Array.isArray(content) ? content : []).filter(isObject).flatMap((b) => (b['type'] === 'text' ? [text(b['text'])] : b['type'] === 'tool_use' ? [toolCall(b['name'], b['input'])] : []));
}

const args: WorkerProvider['args'] = (w, how, text, extra = []) => [...(how === 'print' ? ['-p', '--output-format', 'stream-json', '--verbose'] : []), ...flags(w), ...extra, text];

export const claude = {
  program: host.program,
  token: host.token,
  flags,
  args,
  // Read-only by its tools: it reads, greps and globs, and starts no MCP server, whose tools --tools does not cover. --add-dir alone
  // would load the checkout's skills, so only the user's settings count. --add-dir takes every word up to the next option.
  reviewRun: (model, effort, checkout) => ['claude', '-p', '--output-format', 'json', '--strict-mcp-config', '--tools', 'Read,Grep,Glob', ...(checkout === undefined ? [] : ['--setting-sources', 'user', '--add-dir', checkout]), ...flags({ agent: 'claude', model, ...(effort === undefined ? {} : { effort }) })],
  // The text of its last result object that is no error.
  reviewAnswer: (output) => {
    const r = lastJson(output, (v) => v['type'] === 'result');
    return r?.['is_error'] !== true && typeof r?.['result'] === 'string' ? r['result'] : null;
  },
  prompt: (text) => text,
  // The last result object, with is_error; only this error record counts, never the model's own text.
  limitOf: (output, at) => {
    const r = lastJson(output, (v) => v['type'] === 'result');
    return limitMessage(r?.['is_error'] === true ? text(r['result']) : '', at, true);
  },
  said,
  limitInText: (output, at) => limitMessage(output, at, false),
  readUsage,
  refuseBranchHooks: () => {},
  // Its settings, the hook scripts beside them, its MCP servers, and in its skills folder a skill that is a plugin.
  hookFiles: /^(?:\.mcp\.json|\.claude(?:\/(?:settings(?:\.local)?\.json|hooks(?:\/.*)?|skills(?:\/[^/]+(?:\/(?:\.claude-plugin(?:\/.*)?|hooks(?:\/.*)?|\.mcp\.json))?)?))?)$/,
  session: { id: (output) => turns(output).findLast((r) => r.session !== null)?.session ?? null, open: (id) => ['--resume', id], container: true },
  turns,
  resume: (w, session, text, extra = []) => args(w, 'print', text, [...extra, '--resume', session, '--allow-account-switch']),
} satisfies WorkerProvider;

// The agent provider of Antigravity (contract.mts): its CLI agy, its worker's command line, its usage-limit end, its usage reader
// (`agy usage --json` with `agy models`) and its model list (`agy models`, one "<slug>\t<name>" line each).
import { execFileSync } from 'node:child_process';
import { antigravity as host } from '../antigravity.mts';
import { program } from '@cedarloom/shared/git';
import { agyInstall } from './installs.mts';
import type { Account, AgentUsage, WorkerProvider } from './contract.mts';
import type { Worker } from '../registry.mts';
import { blank, boundedReset, call, iso, json, lastJson, LIST_MS, reading, SESSION_ID, sessions, text, TEXT_PREFIX, toolCall, unknown } from './usage.mts';
import { isObject } from '@cedarloom/shared/is-object';

const flags = ({ mode, model }: Worker) => [...(mode === 'auto' ? ['--mode', 'auto'] : mode === 'bypassPermissions' ? ['--dangerously-skip-permissions'] : []), ...(model === undefined ? [] : ['--model', model])];

// A model's name without the brackets at its end and the blanks before them.
const unbracketed = (name: string) => {
  const open = name.endsWith(')') ? name.indexOf('(', name.lastIndexOf(')', name.length - 2) + 1) : -1;
  return open < 0 ? name : name.slice(0, open).trimEnd();
};

// `agy usage --json` with the "<slug>\t<name>" lines of `agy models`: the signed-in account. Each group's buckets are the windows of
// every model it lists, by the slug whose name is a listed name, or one with its "(Effort)" suffix, with the group's name as their group.
export function parseAgyUsage(usageText: string, modelsText: string): Account {
  const doc = json(usageText, 'agy usage');
  const groups = isObject(doc) && isObject(doc['command']) && isObject(doc['command']['data']) ? doc['command']['data']['groups'] : undefined;
  if (!isObject(doc) || doc['status'] !== 'SUCCESS' || !Array.isArray(groups)) throw new Error('agy usage printed no groups');
  const slugs = modelsText.split('\n').flatMap((line) => { const m = /^(\S+)\t(.+)$/.exec(line); return m ? [{ slug: (m[1] as string).toLowerCase(), name: (m[2] as string).trim() }] : []; });
  const models: Account['models'] = {};
  for (const g of groups) {
    if (!isObject(g) || !Array.isArray(g['buckets'])) throw new Error('agy usage printed a group without buckets');
    const windows = blank();
    for (const b of g['buckets']) {
      if (!isObject(b) || typeof b['remaining_fraction'] !== 'number' || !(b['remaining_fraction'] >= 0 && b['remaining_fraction'] <= 1)) throw new Error('agy usage printed a bucket without a remaining fraction');
      const window = { pct: (1 - b['remaining_fraction']) * 100, resetsAt: iso(b['reset_time'], 'agy usage') };
      if (b['window'] === '5h') windows.five = window;
      else if (b['window'] === 'weekly') windows.seven = window;
    }
    const listed = /Models within this group:\s*([^\n]*)/.exec(String(g['description'] ?? ''))?.[1]?.split(',').map((n) => n.trim()) ?? [];
    const group = typeof g['name'] === 'string' ? { group: g['name'] } : {};
    for (const { slug, name } of slugs) if (listed.includes(name) || listed.includes(unbracketed(name))) models[slug] = { ...windows, ...group };
  }
  if (!Object.keys(models).length) throw new Error('agy usage matched no model of agy models');
  return { agent: 'antigravity', id: 'signed-in', active: true, disabled: false, status: 'ok', age: 0, five: null, seven: null, models };
}

async function readUsage(): Promise<AgentUsage> {
  const agy = program('agy');
  return agy ? reading('antigravity', 'agy usage', async () => { const [usage, models] = await Promise.all([call(agy, ['usage', '--json']), call(agy, ['models'])]); return [parseAgyUsage(usage, models)]; }) : unknown('antigravity', 'agy usage', 'agy not on PATH');
}

// Headless, agy denies each tool a permission prompt would ask for, as a read outside its folder or a command, and then ends with an empty
// response: the prompt keeps the reviewer to review.txt, which it may read, whatever the brief asks.
const REVIEW_PROMPT = 'Read the file review.txt in the current folder in full with your file read tool, not a shell command. It holds a review brief and then the diff to review, which is all this run gets: it denies every other tool, and a denied tool ends it with no review. So read no other file and run no command, even where the brief asks for one, and name in the review what you could not check. Do what the brief asks and reply with the review as text: write no plan or other file.';

// Shared usage-limit patterns: a TerminalQuotaError, "exhausted your capacity" or "quota reached", with "reset after 2h30m5s" or
// "Resets in 37h29m20s". A RetryableQuotaError, a per-minute limit agy retries itself, is none.
const LIMIT = /TerminalQuotaError|(?:You\s+have\s+)?exhausted\s+your\s+capacity|(?:Individual\s+)?quota\s+reached/i;
const TEXT_LIMIT = new RegExp(`${TEXT_PREFIX}(?:RESOURCE_EXHAUSTED:\\s*)?(?:${LIMIT.source})`, 'gi');
const RESETS = /\breset(?:s)?\s+(?:after|in)\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i;

function limitMessage(said: string, at: number, fromText: boolean): { resetsAt: number | null } | null {
  let hit: RegExpExecArray | undefined;
  let prevEnd = 0;
  for (const m of said.matchAll(fromText ? TEXT_LIMIT : new RegExp(LIMIT.source, 'gi'))) {
    if (hit) prevEnd = hit.index + hit[0].length;
    hit = m;
  }
  if (!hit) return null;
  if (!/TerminalQuotaError|quota\s+reached/i.test(hit[0])) {
    const matchStart = said[hit.index] === '\n' ? hit.index + 1 : hit.index;
    const blank = said.lastIndexOf('\n\n', matchStart);
    const blockStart = Math.max(prevEnd, blank < 0 ? 0 : blank + 2);
    const lineEnd = said.indexOf('\n', hit.index + hit[0].length);
    if (/RetryableQuotaError/i.test(said.slice(blockStart, lineEnd < 0 ? undefined : lineEnd))) return null;
  }
  const m = RESETS.exec(said.slice(hit.index));
  const wait = m && (m[1] || m[2] || m[3]) ? ((Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 1000 : null;
  return { resetsAt: wait === null ? null : boundedReset(at + wait, at) };
}

// The result of a run's output: a worker's stream-json holds it in its last result event, a reviewer's json is that object alone.
function resultOf(output: string): Record<string, unknown> | undefined {
  const last = lastJson(output, (v) => v['event'] === undefined || v['event'] === 'result');
  return last?.['event'] === undefined ? last : isObject(last['result']) ? last['result'] : undefined;
}
// The type and message of a result's error, which may be a text alone; undefined without one.
function errorOf(result: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  const error = result?.['error'];
  return typeof error === 'string' ? { message: error } : isObject(error) ? error : undefined;
}

const stepOf = (event: Record<string, unknown> | null | undefined) => (event?.['event'] === 'step_update' && isObject(event['step_update']) ? event['step_update'] : undefined);
// A message comes in parts, each the next piece of its text (text_delta), and ends with the part DONE, else with a later step of its
// conversation or the run's result.
function message(events: (Record<string, unknown> | null)[], at: number): { text: string; parts: number[] } | null | undefined {
  const first = stepOf(events[at]);
  if (first?.['step_type'] !== 'agent_response') return undefined;
  const parts: number[] = [];
  let whole = '';
  for (let i = at; i < events.length; i++) {
    if (events[i]?.['event'] === 'result') return { text: whole, parts };
    const step = stepOf(events[i]);
    if (step?.['conversation_id'] !== first['conversation_id']) continue;
    if (Number(step?.['step_index']) > Number(first['step_index'])) return { text: whole, parts };
    if (step?.['step_index'] !== first['step_index']) continue;
    whole += text(step?.['text_delta']);
    parts.push(i);
    if (step?.['state'] === 'DONE') return { text: whole, parts };
  }
  return null;
}
// A tool call as it starts, and the error a run ended with; its result repeats the last message.
function said(event: Record<string, unknown>): string[] {
  if (event['event'] === 'result') return [text(errorOf(isObject(event['result']) ? event['result'] : undefined)?.['message'])];
  const step = stepOf(event);
  return step?.['step_type'] === 'tool' && step['state'] === 'ACTIVE' ? [toolCall(step['tool_name'], isObject(step['tool_info']) ? step['tool_info']['parameters'] : undefined)] : [];
}

export const antigravity = {
  program: host.program,
  token: host.token,
  models: async (file) => {
    const out = execFileSync(file, ['models'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: LIST_MS, killSignal: 'SIGKILL', windowsHide: true });
    return out.split('\n').flatMap((line) => /^(\S+)\t/.exec(line)?.[1] ?? []);
  },
  flags,
  // agy's -p takes the prompt as its value.
  args: (w, how, text) => [...(how === 'print' ? ['--output-format', 'stream-json'] : []), ...flags(w), how === 'print' ? '-p' : '-i', text],
  // Each run's init event names its conversation, a resumed run's the same one again.
  turns: (output) => sessions(output, (v) => (v['event'] === 'init' ? v['conversation_id'] : undefined), SESSION_ID).map((session) => ({ session, stopped: false })),
  resume: (w, session, text) => ['--output-format', 'stream-json', ...flags(w), '--conversation', session, '-p', text],
  prompt: (text) => text,
  // agy takes its prompt as an argument, never from stdin, so the reviewer reads review.txt itself. Plan mode is read-only: it denies a
  // command or a file write even where the user's settings allow it.
  reviewRun: (model, effort) => ['agy', '--output-format', 'json', '--mode', 'plan', '--model', model, ...(effort === undefined ? [] : ['--effort', effort]), '-p', REVIEW_PROMPT],
  // The response of its last object that has one.
  reviewAnswer: (output) => {
    const r = lastJson(output, (v) => typeof v['response'] === 'string');
    return typeof r?.['response'] === 'string' ? r['response'] : null;
  },
  // Its last JSON object's error names a model it does not offer now: agy's list of models changes by itself, so the next candidate runs.
  unoffered: (output) => /is not recognized as a known model/.test(text(lastJson(output, () => true)?.['error'])),
  // The error of its result; only this error record counts, never the model's own text.
  limitOf: (output, at) => {
    const e = errorOf(resultOf(output));
    if (!e || e['type'] === 'RetryableQuotaError') return null;
    return limitMessage(`${text(e['type'])}\n${text(e['message'])}`, at, false);
  },
  said,
  message,
  limitInText: (output, at) => limitMessage(output, at, true),
  readUsage,
  refuseBranchHooks: () => {},
  // Its hooks, the scripts beside them, its MCP servers and the project's plugins.
  hookFiles: /^\.agents(?:\/(?:hooks\.json|mcp_config\.json|(?:hooks|plugins)(?:\/.*)?))?$/,
  // agy runs a --mode the signed-in account lacks in its default mode, which denies a headless worker every file read, with one stderr
  // warning. A print run cut off after 1 ms prints that warning and spends no tokens.
  modeCheck: (w) => (w.mode !== 'auto' ? null : {
    args: ['--print-timeout', '1ms', '--output-format', 'json', ...flags(w), '-p', 'Reply OK.'],
    problem: (stderr) => {
      const warned = /--mode \S+ is not available for this account/.exec(stderr);
      return warned ? `agy says ${warned[0]}, and its default mode lets a headless worker read no file` : null;
    },
  }),
  // In a sandbox it does not read the machine's plugins: the container mounts CedarLoom as its own.
  refuseHooksOff: (boxed = false) => {
    if (boxed) return;
    const install = agyInstall(process.env);
    if (!install?.enabled) throw new Error(`an Antigravity worker would run without the CedarLoom hooks, the guard among them: ${install ? 'turn the plugin on with agy plugin enable cedarloom' : 'agy plugin list --json names no cedarloom plugin: install it with cedarloom setup'}`);
  },
} satisfies WorkerProvider;

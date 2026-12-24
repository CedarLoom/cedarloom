// The events the collector stored (../otel.mts) in the usage scan: what each session's own telemetry says of it, and, for a Claude Code
// session, each model request's tokens, cost and attribution in place of the transcript's estimate.
import { join } from 'node:path';
import type { Agent } from '@cedarloom/hosts/registry';
import { telemetryFolder } from '../otel.mts';
import { entries, lines, parsed } from './files.mts';
import { addSpent, type Cell, credited, type Kind, name, type Scan, type Spent, sumOf, type Tokens, type Usage, zero } from './usage.mts';

type Request = { time: string; model: string; spent: Spent; usd: number; subagent: string | null; skill: string | null; tool: string | null };
// What a session's events say: its model requests with their time and cost, its hook runs with theirs, and the plugins it loaded.
export type Telemetry = { agent: Agent; session: string; requests: number; request_ms: number; cost_usd: number | null; hooks: number; hook_ms: number; plugins: string[] };
type Session = Telemetry & { calls: Request[]; skills: Map<string, number> };

type Attributes = Record<string, unknown>;
type Export = { resourceLogs?: { scopeLogs?: { logRecords?: { attributes?: { key: string; value?: Record<string, unknown> }[] }[] }[] }[] } | undefined;
// The attributes of each event of a line of the file exporter. The file is data a local process may have sent: a line of another shape has none.
function eventsOf(text: string): Attributes[] {
  const list = <T,>(value: T[] | undefined): T[] => (Array.isArray(value) ? value.filter((v) => typeof v === 'object' && v !== null) : []);
  return list((parsed(text) as Export)?.resourceLogs).flatMap((r) => list(r.scopeLogs)).flatMap((s) => list(s.logRecords))
    .map((record) => Object.fromEntries(list(record.attributes).map(({ key, value }) => [key, value?.['stringValue'] ?? value?.['intValue'] ?? value?.['doubleValue']])));
}

const count = (value: unknown) => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : 0; };
const named = (value: unknown) => (typeof value === 'string' && value ? name(value) : null);
// A tool as Claude Code's transcripts name it: the events name an MCP tool and its server apart.
const toolOf = (e: Attributes) => (typeof e['mcp_server.name'] === 'string' ? name(`mcp__${e['mcp_server.name'].replace(/[^\w-]/g, '_')}__${String(e['mcp_tool.name'] ?? 'other').replace(/[^\w-]/g, '_')}`) : null);

// The sessions with events since the scan's first time; an event a retried export stored twice counts once.
async function sessionsOf(scan: Scan): Promise<Map<string, Session>> {
  const sessions = new Map<string, Session>(), seen = new Set<string>();
  const folder = telemetryFolder();
  for (const file of entries(folder, false).filter((f) => /^events.*\.jsonl$/.test(f))) for await (const text of lines(join(folder, file))) for (const e of eventsOf(text)) {
    const event = String(e['event.name']), codex = event.startsWith('codex.');
    const time = scan.timeOf(e['event.timestamp']), id = named(e[codex ? 'conversation.id' : 'session.id']);
    if (!time || !id) continue;
    const key = [id, event, time, e['event.sequence'], e['duration_ms']].join('\0');
    if (seen.has(key)) continue;
    seen.add(key);
    const agent: Agent = codex ? 'codex' : 'claude';
    const session = sessions.get(`${agent}\0${id}`) ?? { agent, session: id, requests: 0, request_ms: 0, cost_usd: null, hooks: 0, hook_ms: 0, plugins: [], calls: [], skills: new Map<string, number>() };
    sessions.set(`${agent}\0${id}`, session);
    const plugin = named(e['plugin.name']), skill = named(e['skill.name']);
    if (event === 'plugin_loaded') { if (plugin && !session.plugins.includes(plugin)) session.plugins.push(plugin); }
    else if (event === 'skill_activated') { if (skill) session.skills.set(skill, (session.skills.get(skill) ?? 0) + 1); }
    else if (event === 'hook_execution_complete') { session.hooks++; session.hook_ms += count(e['total_duration_ms']); }
    else if (event === 'codex.turn_cost') session.cost_usd = (session.cost_usd ?? 0) + count(e['usage.estimated_usd']);
    else if (event === 'api_request' || event === 'codex.api_request' || event === 'codex.websocket_request') {
      session.requests++;
      session.request_ms += count(e['duration_ms']);
      if (codex) continue;
      const usd = count(e['cost_usd']);
      session.cost_usd = (session.cost_usd ?? 0) + usd;
      session.calls.push({
        // [1m] marks the long context window, which the transcripts leave out.
        time, usd, model: name(String(e['model']).replace(/\[.*$/, '')), skill, tool: toolOf(e), subagent: named(e['agent.name']) ?? (e['agent_id'] ? 'other' : null),
        spent: { input_tokens: count(e['input_tokens']), output_tokens: count(e['output_tokens']), cache_creation_input_tokens: count(e['cache_creation_tokens']), cache_read_input_tokens: count(e['cache_read_tokens']) },
      });
    }
  }
  return sessions;
}

// Puts a session's requests in place of what its transcript spent: its token rows, its cells, and the tokens of its skill, subagent and
// MCP tool rows. A built-in tool's row keeps its part of the transcript's turns, as no event names the tool a request answered.
function replace(scan: Scan, own: Tokens[], { session, calls, skills }: Session) {
  const { project } = own[0]!, account = own.findLast((r) => r.account !== null)?.account ?? null;
  const at = { agent: 'claude' as const, project, session };
  for (const [key, row] of scan.tokens) if (own.includes(row)) scan.tokens.delete(key);
  scan.cells.splice(0, scan.cells.length, ...scan.cells.filter((c) => c.agent !== 'claude' || c.session !== session));
  const measured = [...scan.usage.values()].filter((r) => r.agent === 'claude' && r.session === session && (r.kind === 'skill' || r.kind === 'subagent' || (r.kind === 'tool' && r.name.startsWith('mcp__'))));
  for (const row of measured) Object.assign(row, credited(), { usd: 0 });
  // The row a request counts for: of its day, else the session's last one, else, for an item no transcript line names, one of its own.
  const rowOf = (kind: Kind, n: string, time: string): Usage => {
    const day = time.slice(0, 10), rows = measured.filter((r) => r.kind === kind && (r.name === n || n.endsWith(`:${r.name}`)));
    const found = rows.find((r) => r.day === day) ?? rows.at(-1);
    if (found) return found;
    const row: Usage = { ...at, day, kind, name: n, count: kind === 'skill' ? skills.get(n) ?? 0 : 0, errors: 0, last_used: time, wall_ms: 0, usd: 0, ...credited() };
    scan.usage.set(['claude', project, session, day, kind, n].join('\0'), row);
    measured.push(row);
    return row;
  };
  for (const { time, model, spent, usd, subagent, skill, tool } of calls) {
    const day = time.slice(0, 10), key = ['claude', project, session, day, model, account, subagent !== null, subagent].join('\0');
    const row = scan.tokens.get(key) ?? { ...at, day, model, account, subagent: subagent !== null, ...(subagent === null || subagent === 'other' ? {} : { subagent_type: subagent }), usd: 0, ...zero() };
    addSpent(row, spent);
    row.usd! += usd;
    scan.tokens.set(key, row);
    const cell: Cell = { ...at, model, account, subagent, skill, tool, usd, ...spent };
    scan.cells.push(cell);
    for (const [kind, n] of [['skill', skill], ['subagent', subagent], ['tool', tool]] as const) if (n !== null) {
      const used = rowOf(kind, n, time);
      addSpent(used, spent);
      used.usd! += usd;
    }
  }
}

/** Reads the events into the scan, after its transcripts, and returns each session's summary. A session's requests replace its transcript's
 * estimate only where they hold all of it: with fewer tokens than the transcript, the collector was off for a part. */
export async function telemetry(scan: Scan): Promise<Telemetry[]> {
  const sessions = await sessionsOf(scan);
  for (const session of sessions.values()) {
    const own = [...scan.tokens.values()].filter((r) => r.agent === session.agent && r.session === session.session);
    const sum = (rows: Spent[]) => rows.reduce((n, r) => n + sumOf(r), 0);
    if (session.calls.length && own.length && sum(session.calls.map((c) => c.spent)) >= sum(own)) replace(scan, own, session);
  }
  return [...sessions.values()].map(({ calls: _calls, skills: _skills, ...summary }) => summary);
}

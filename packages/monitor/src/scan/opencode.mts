// OpenCode's sessions in the usage scan: its tools, skills, subagents and tokens, from its database.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { resultChars } from '../context.mts';
import { model as modelName } from '../inventory/items.mts';
import { sqlite } from './antigravity.mts';
import { parsed } from './files.mts';
import { credit, creditAll, type Credited, credited, folderOf, name, references, type Reader, type Scan, skillTimer, type Spent, splitTurn, type Usage } from './usage.mts';

type Session = { id: string; parent_id: string | null; directory: string };
type Message = { role?: unknown; agent?: unknown; modelID?: unknown; tokens?: { input?: unknown; output?: unknown; reasoning?: unknown; cache?: { read?: unknown; write?: unknown } } };
type Part = { type?: unknown; tool?: unknown; callID?: unknown; state?: { status?: unknown; input?: Record<string, unknown>; output?: unknown; metadata?: { sessionId?: unknown }; time?: { start?: unknown; end?: unknown } } };

const record = <T,>(text: unknown) => { const value = parsed(text); return (typeof value === 'object' && value !== null ? value : {}) as T; };
const ms = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

// opencode.db in OpenCode's folder of the XDG data home: a row per session, message and part of a message, the last two with their
// record as JSON. A subagent runs as a session of its own that names its parent, and counts for the first session above it, marked as
// a subagent's. A job's private home is not read: a worker writes the database there, and the scan opens none a worker wrote.
async function read(scan: Scan) {
  const data = process.env['XDG_DATA_HOME'];
  const file = join(data && isAbsolute(data) ? data : join(process.env['HOME'] || homedir(), '.local', 'share'), 'opencode', 'opencode.db');
  if (!existsSync(file)) return;
  const Sqlite = await sqlite();
  let db: DatabaseSync | undefined;
  try {
    db = new Sqlite(file, { readOnly: true });
    readSessions(scan, db);
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'ERR_SQLITE_ERROR') throw error;
    console.error(`scan: OpenCode's sessions left out: ${file}: ${(error as Error).message}`);
  } finally { db?.close(); }
}

function readSessions(scan: Scan, db: DatabaseSync) {
  const { skip, timeOf, note, counter, measured, parts, from } = scan;
  const sessions = new Map((db.prepare('select id, parent_id, directory from session').all() as Session[]).map((s) => [s.id, s]));
  const rootOf = (session: Session) => {
    let at = session;
    const seen = new Set<string>();
    while (at.parent_id !== null && !seen.has(at.id) && sessions.has(at.parent_id)) {
      seen.add(at.id);
      at = sessions.get(at.parent_id)!;
    }
    return at;
  };
  const messagesOf = db.prepare('select id, time_created, data from message where session_id = ? order by time_created, id');
  const partsOf = db.prepare('select message_id, data from part where session_id = ? order by time_created, id');
  // By the subagent's own session id: the rows of the calls that started and resumed it with their times, and what the session spent.
  const spawns = new Map<string, { row: Usage; from: number; to: number }[]>();
  const children = new Map<string, { spent: Credited; lastTime: number }>();
  for (const { id: own } of db.prepare('select distinct session_id id from message where time_created >= ? order by session_id').all(from) as { id: string }[]) {
    const found = sessions.get(own);
    if (!found) continue;
    const root = rootOf(found);
    if (skip('opencode', root.directory)) continue;
    const project = folderOf(root.directory), session = name(root.id), subagent = root !== found;
    const messages = messagesOf.all(own) as { id: string; time_created: number; data: string }[];
    const records = Map.groupBy(partsOf.all(own) as { message_id: string; data: string }[], (p) => p.message_id);
    const type = subagent ? name(record<Message>(messages[0]?.data).agent) : undefined;
    const count = counter('opencode', project, session, subagent, type);
    const window = measured?.transcript('opencode', project, session, type ?? 'session');
    scan.read.push([project, session]);
    note(session, root.directory);
    const key = `opencode\0${session}`;
    (parts.get(key) ?? parts.set(key, []).get(key)!).push(own);
    const skill = skillTimer();
    const spent = credited();
    let lastTime = 0;
    for (const { id, time_created: at, data } of messages) {
      const message = record<Message>(data);
      const time = timeOf(new Date(at).toISOString());
      if (!time) {
        if (message.role === 'assistant') window?.skip();
        continue;
      }
      if (message.role === 'user') skill.prompt(at);
      else skill.at(at);
      lastTime = Math.max(lastTime, at);
      const steps = (records.get(id) ?? []).map((p) => record<Part>(p.data));
      if (steps.some((p) => p.type === 'compaction')) window?.compaction();
      if (message.role !== 'assistant') continue;
      // A skill is active from the turn after the one that loads it.
      const active = skill.row;
      const tools: Usage[] = [];
      for (const { type: kind, tool: called, callID, state } of steps) {
        if (kind !== 'tool') continue;
        const tool = name(called);
        const input = state?.input ?? {};
        const start = ms(state?.time?.start), end = ms(state?.time?.end);
        const toolRow = count.call(time, tool, JSON.stringify(input));
        tools.push(toolRow);
        const rows = [toolRow];
        if (start !== undefined && end !== undefined) {
          toolRow.wall_ms += Math.max(0, end - start);
          lastTime = Math.max(lastTime, end);
          skill.at(end);
        }
        if (state?.output !== undefined) measured?.result('opencode', project, session, tool, resultChars(state.output), typeof callID === 'string' ? callID : undefined);
        if (tool === 'task' || tool === 'subagent') {
          const row = count.bump(time, 'subagent', name(input['subagent_type']));
          rows.push(row);
          const child = state?.metadata?.sessionId;
          if (typeof child === 'string' && start !== undefined) (spawns.get(child) ?? spawns.set(child, []).get(child)!).push({ row, from: start, to: end ?? start });
        }
        const path = input['filePath'];
        const loaded = tool === 'skill' ? name(input['name']) : tool === 'read' && typeof path === 'string' && basename(path) === 'SKILL.md' ? name(basename(dirname(path))) : undefined;
        if (loaded !== undefined) {
          const row = count.bump(time, 'skill', loaded);
          rows.push(row);
          if (state?.status === 'completed') skill.use(row);
        }
        if (['read', 'bash', 'shell', 'grep'].includes(tool)) for (const reference of references(JSON.stringify(input))) rows.push(count.bump(time, 'reference', reference));
        if (state?.status === 'error') for (const row of rows) row.errors++;
      }
      const model = modelName(message.modelID), used = message.tokens;
      if (!used || model === null) continue;
      // Its output leaves out the reasoning tokens.
      const turn: Spent = { input_tokens: Number(used.input) || 0, output_tokens: (Number(used.output) || 0) + (Number(used.reasoning) || 0), cache_creation_input_tokens: Number(used.cache?.write) || 0, cache_read_input_tokens: Number(used.cache?.read) || 0 };
      count.spend(time.slice(0, 10), model, turn);
      window?.call(at, turn.input_tokens + turn.cache_creation_input_tokens + turn.cache_read_input_tokens, turn.cache_creation_input_tokens, model);
      credit(spent, turn, model);
      if (active) credit(active, turn, model);
      splitTurn(tools, turn, model);
      count.attribute(model, turn, active, tools.map((t) => t.name));
    }
    skill.use(undefined);
    if (subagent) children.set(own, { spent, lastTime });
  }
  for (const [child, calls] of spawns) {
    const found = children.get(child), last = calls.reduce((a, b) => (b.from >= a.from ? b : a));
    // The last call may run on in the background, up to its session's last message.
    for (const call of calls) call.row.wall_ms += Math.max(0, Math.max(call.to, call === last ? found?.lastTime ?? 0 : 0) - call.from);
    if (found) creditAll(last.row, found.spent);
  }
}

export const opencode: Reader = { agent: 'opencode', read };

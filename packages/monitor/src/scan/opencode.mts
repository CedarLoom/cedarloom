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

type Session = { id: string; parent_id: string | null; directory: string; agent: string | null };
type Message = { content?: unknown; model?: { id?: unknown }; tokens?: { input?: unknown; output?: unknown; reasoning?: unknown; cache?: { read?: unknown; write?: unknown } } };
type Part = { type?: unknown; id?: unknown; name?: unknown; state?: { status?: unknown; input?: unknown; content?: unknown; metadata?: { sessionID?: unknown; name?: unknown } }; time?: { created?: unknown; ran?: unknown; completed?: unknown } };

const record = <T,>(text: unknown) => { const value = parsed(text); return (typeof value === 'object' && value !== null ? value : {}) as T; };
const ms = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

// opencode.db in OpenCode's folder of the XDG data home (packages/core/src/session/sql.ts of its source): a row per session, message and
// part of an assistant's message, the last two with their record as JSON; a session moved from version 1 has its parts in the message's
// content. A subagent runs as a session of its own that names its parent, and counts for the first session above it, marked as a
// subagent's. A job's private home is not read: a worker writes the database there, and the scan opens none a worker wrote.
async function read(scan: Scan) {
  const data = process.env['XDG_DATA_HOME'];
  const file = join(data && isAbsolute(data) ? data : join(process.env['HOME'] || homedir(), '.local', 'share'), 'opencode', 'opencode.db');
  if (!existsSync(file)) return;
  const Sqlite = sqlite();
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
  const sessions = new Map((db.prepare('select id, parent_id, directory, agent from session_v2').all() as Session[]).map((s) => [s.id, s]));
  const rootOf = (session: Session) => {
    let at = session;
    const seen = new Set<string>();
    while (at.parent_id !== null && !seen.has(at.id) && sessions.has(at.parent_id)) {
      seen.add(at.id);
      at = sessions.get(at.parent_id)!;
    }
    return at;
  };
  const messagesOf = db.prepare("select id, type, time_created, data from session_message where session_id = ? and type in ('user', 'assistant', 'compaction') order by seq");
  const partsOf = db.prepare('select message_id, data from session_part where session_id = ? order by message_id, ordinal');
  // By the subagent's own session id: the rows of the calls that started and resumed it with their times, and what the session spent.
  const spawns = new Map<string, { row: Usage; from: number; to: number }[]>();
  const children = new Map<string, { spent: Credited; lastTime: number }>();
  for (const { id: own } of db.prepare('select distinct session_id id from session_message where time_created >= ? order by session_id').all(from) as { id: string }[]) {
    const found = sessions.get(own);
    if (!found) continue;
    const root = rootOf(found);
    if (skip('opencode', root.directory)) continue;
    const project = folderOf(root.directory), session = name(root.id), subagent = root !== found;
    const messages = messagesOf.all(own) as { id: string; type: string; time_created: number; data: string }[];
    const records = Map.groupBy(partsOf.all(own) as { message_id: string; data: string }[], (p) => p.message_id);
    const type = subagent ? name(found.agent) : undefined;
    const count = counter('opencode', project, session, subagent, type);
    const window = measured?.transcript('opencode', project, session, type ?? 'session');
    scan.read.push([project, session]);
    note(session, root.directory);
    const key = `opencode\0${session}`;
    (parts.get(key) ?? parts.set(key, []).get(key)!).push(own);
    const skill = skillTimer();
    const spent = credited();
    let lastTime = 0;
    for (const { id, type: kind, time_created: at, data } of messages) {
      const message = record<Message>(data);
      const time = timeOf(new Date(at).toISOString());
      if (!time) {
        if (kind === 'assistant') window?.skip();
        continue;
      }
      if (kind === 'user') skill.prompt(at);
      else skill.at(at);
      lastTime = Math.max(lastTime, at);
      const steps = [...(records.get(id) ?? []).map((p) => record<Part>(p.data)), ...(Array.isArray(message.content) ? message.content as Part[] : [])];
      if (kind === 'compaction') window?.compaction();
      // A skill is active from the turn after the one that loads it.
      const active = skill.row;
      const tools: Usage[] = [];
      for (const { type: part, name: called, id: callID, state, time: took } of steps) {
        if (part !== 'tool') continue;
        const tool = name(called);
        // While the model still writes the call its input is a text.
        const input = (typeof state?.input === 'object' ? state.input ?? {} : {}) as Record<string, unknown>;
        const start = ms(took?.ran ?? took?.created), end = ms(took?.completed);
        const toolRow = count.call(time, tool, JSON.stringify(input));
        tools.push(toolRow);
        const rows = [toolRow];
        if (start !== undefined && end !== undefined) {
          scan.timed(toolRow, start, end);
          lastTime = Math.max(lastTime, end);
          skill.at(end);
        }
        if (state?.content !== undefined) measured?.result('opencode', project, session, tool, resultChars(state.content), typeof callID === 'string' ? callID : undefined);
        if (tool === 'subagent') {
          const row = count.bump(time, 'subagent', name(input['agent']));
          rows.push(row);
          const child = state?.metadata?.sessionID;
          if (typeof child === 'string' && start !== undefined) (spawns.get(child) ?? spawns.set(child, []).get(child)!).push({ row, from: start, to: end ?? start });
        }
        const path = input['path'];
        const loaded = tool === 'skill' ? name(state?.metadata?.name ?? input['id']) : tool === 'read' && typeof path === 'string' && basename(path) === 'SKILL.md' ? name(basename(dirname(path))) : undefined;
        if (loaded !== undefined) {
          const row = count.bump(time, 'skill', loaded);
          rows.push(row);
          if (state?.status === 'completed') skill.use(row);
        }
        if (['read', 'shell', 'grep'].includes(tool)) for (const reference of references(JSON.stringify(input))) rows.push(count.bump(time, 'reference', reference));
        if (state?.status === 'error') for (const row of rows) row.errors++;
      }
      const model = modelName(message.model?.id), used = message.tokens;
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

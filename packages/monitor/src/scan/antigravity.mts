// Antigravity's conversations in the usage scan: its tools, skills, subagents and tokens.
import { basename, dirname, join, sep } from 'node:path';
import { antigravityFolders } from '@cedarloom/shared/state';
import { resultChars } from '../context.mts';
import { entries, files, readObject } from './files.mts';
import { type Counter, credit, creditAll, type Credited, credited, folderOf, hasTokens, NAME, name, references, type Reader, type Scan, skillTimer, type Spent, splitTurn, type Usage, type Window } from './usage.mts';

type Step = { type?: unknown; status?: unknown; created_at?: unknown; model?: unknown; tool_calls?: unknown; content?: unknown; input_tokens?: unknown; output_tokens?: unknown; cache_read_tokens?: unknown };
type Call = { name?: unknown; args?: { TypeName?: unknown; Path?: unknown } };
type Database = typeof import('node:sqlite').DatabaseSync;

// node:sqlite, which Node.js 22 marks experimental with a warning when it loads; the scan only reads with it.
export async function sqlite(): Promise<Database> {
  const { emitWarning } = process;
  process.emitWarning = (warning: string | Error, ...rest: unknown[]) => {
    if (!(rest[0] === 'ExperimentalWarning' && String(warning).includes('SQLite'))) (emitWarning as (...args: unknown[]) => void).call(process, warning, ...rest);
  };
  try {
    return (await import('node:sqlite')).DatabaseSync;
  } finally {
    process.emitWarning = emitWarning;
  }
}

// The workspace folder of an Antigravity conversation: the string field of its metadata blob, a protobuf with no published schema,
// that starts with file:///, sliced by the length varint before it. Undefined when its database is missing or holds none.
function workspace(Sqlite: Database, file: string) {
  let data: unknown;
  try {
    const db = new Sqlite(file, { readOnly: true });
    try { data = db.prepare('select data from trajectory_metadata_blob').get()?.['data']; } finally { db.close(); }
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'ERR_SQLITE_ERROR') throw error;
    return undefined;
  }
  if (!(data instanceof Uint8Array)) return undefined;
  const bytes = Buffer.from(data);
  const at = bytes.indexOf('file:///');
  // A varint's last byte has the high bit clear and each byte before it the high bit set.
  if (at < 1 || bytes[at - 1]! & 0x80) return undefined;
  let start = at - 1;
  while (start > 0 && bytes[start - 1]! & 0x80) start--;
  let length = 0;
  for (let i = at - 1; i >= start; i--) length = length * 128 + (bytes[i]! & 0x7f);
  if (at + length > bytes.length) return undefined;
  try { return decodeURIComponent(bytes.subarray(at + 'file://'.length, at + length).toString('utf8')); } catch { return undefined; }
}

// brain/<conversation>/.system_generated/logs/transcript_full.jsonl, one per conversation, whose database in conversations/ names its
// workspace. A subagent runs as a conversation of its own and counts as its own session, not marked as a subagent's. In each
// Antigravity folder (antigravityFolders). A job's is read through real folders only (files), as a worker writes it, and its workspace
// is the job's worktree, from the host's job record three folders up: the scan opens no database a worker wrote.
async function read(scan: Scan) {
  const { skip, recent, timeOf, note, counter, records, measured } = scan;
  const [agHome, ...agJobs] = antigravityFolders();
  const conversations: { root: string; id: string; job: boolean; worktree?: unknown }[] = [
    ...entries(join(agHome, 'brain'), false).map((id) => ({ root: agHome, id, job: false })),
    ...agJobs.flatMap((root) => {
      const worktree = readObject(join(root, '..', '..', '..', 'job.json'))?.worktree;
      return files(root).sort().flatMap((path) => {
        const [top, id, ...rest] = path.split(sep);
        return top === 'brain' && id && rest.join('/') === '.system_generated/logs/transcript_full.jsonl' ? [{ root, id, job: true, worktree }] : [];
      });
    }),
  ];
  const Sqlite = conversations.some((c) => !c.job) ? await sqlite() : undefined;
  // By folder and conversation: a job's conversation never stands for the host's of the same id.
  const agTokens = new Map<string, { project: string; session: string; spent: Credited; count: Counter; lastTime: number }>();
  const agSubLinks: { child: string; row: Usage; from: number; to: number }[] = [];
  const agWindows = new Map<string, Window | undefined>();
  for (const { root, id, job, worktree } of conversations) {
    const file = join(root, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl');
    if (!recent(file)) continue;
    const folder = job ? (typeof worktree === 'string' ? worktree : undefined) : Sqlite && workspace(Sqlite, join(root, 'conversations', `${id}.db`));
    if (skip('antigravity', folder)) continue;
    const session = name(id);
    const project = folder === undefined ? 'other' : folderOf(folder);
    scan.read.push([project, session]);
    note(session, folder);
    const count = counter('antigravity', project, session);
    const window = measured?.transcript('antigravity', project, session, job ? 'worker' : 'session');
    agWindows.set(`${root}\0${id}`, window);
    let model: string | undefined;
    const skill = skillTimer();
    let lastTime = 0;
    const convSpent = credited();
    // The steps after a model response are the results of its tool calls, in their order: per call the rows its error counts for.
    let open: { tool?: string; rows: Usage[]; from?: number; subagent?: Usage | undefined; skill?: Usage | undefined }[] = [];
    for await (const step of records(file) as AsyncIterable<Step | null>) {
      const time = timeOf(step?.created_at);
      if (!time && step?.type === 'PLANNER_RESPONSE') window?.skip();
      if (time) {
        lastTime = Math.max(lastTime, Date.parse(time));
        if (step?.type !== 'USER_INPUT') skill.at(Date.parse(time));
      }
      if (step?.type === 'USER_INPUT') skill.prompt(time ? Date.parse(time) : 0);
      let spent: Spent | undefined;
      if (step?.type === 'PLANNER_RESPONSE' || step?.type === 'CHECKPOINT') {
        if (typeof step.model === 'string' && NAME.test(step.model)) model = step.model;
        // A checkpoint, a compaction, names no model: its tokens count for the model before it.
        if (time && model && step.input_tokens !== undefined) {
          spent = { input_tokens: Number(step.input_tokens) || 0, output_tokens: Number(step.output_tokens) || 0, cache_creation_input_tokens: 0, cache_read_input_tokens: Number(step.cache_read_tokens) || 0 };
          count.spend(time.slice(0, 10), model, spent);
          // Antigravity names no cache write, so its calls count for the startup context alone.
          if (step.type === 'PLANNER_RESPONSE') window?.call(Date.parse(time), spent.input_tokens + spent.cache_read_input_tokens, 0, model);
          else {
            window?.compaction();
            count.attribute(model, spent, undefined, []);
          }
          credit(convSpent, spent, model);
          if (step.type === 'PLANNER_RESPONSE' && skill.row) credit(skill.row, spent, model);
        }
      }
      if (step?.type === 'PLANNER_RESPONSE') {
        const toolRows: Usage[] = [];
        open = (Array.isArray(step.tool_calls) ? (step.tool_calls as (Call | null)[]) : []).map((call) => {
          if (!time) return { rows: [] };
          const tool = name(call?.name);
          const path = call?.args?.Path;
          const toolRow = count.call(time, tool, JSON.stringify(call?.args ?? null));
          toolRows.push(toolRow);
          const rows = [toolRow];
          let subRow: Usage | undefined;
          let skillRow: Usage | undefined;
          if (tool === 'invoke_subagent') {
            subRow = count.bump(time, 'subagent', name(call?.args?.TypeName));
            rows.push(subRow);
          }
          if (tool === 'read_file' && typeof path === 'string' && basename(path) === 'SKILL.md') {
            skillRow = count.bump(time, 'skill', name(basename(dirname(path))));
            rows.push(skillRow);
          }
          if (tool === 'read_file' || tool === 'run_command') for (const reference of references(JSON.stringify(call?.args ?? null))) rows.push(count.bump(time, 'reference', reference));
          return { tool, rows, from: Date.parse(time), subagent: subRow, skill: skillRow };
        });
        if (spent && model) {
          splitTurn(toolRows, spent, model);
          count.attribute(model, spent, skill.row, toolRows.map((t) => t.name));
        }
      } else if (step?.type === 'GENERIC') {
        const item = open.shift();
        if (item?.tool !== undefined) measured?.result('antigravity', project, session, item.tool, resultChars(step.content));
        if (item) {
          if (item.from !== undefined && time) item.rows[0]!.wall_ms += Math.max(0, Date.parse(time) - item.from);
          if (step.status === 'ERROR') for (const row of item.rows) row.errors++;
          else if (item.skill) skill.use(item.skill);
          if (item.subagent && typeof step.content === 'string') {
            const child = /"conversationId"\s*:\s*"([\w.:@-]{1,100})"/.exec(step.content)?.[1];
            if (child && item.from !== undefined) agSubLinks.push({ child: `${root}\0${child}`, row: item.subagent, from: item.from, to: time ? Date.parse(time) : item.from });
          }
        }
      }
    }
    skill.use(undefined);
    if (hasTokens(convSpent)) agTokens.set(`${root}\0${id}`, { project, session, spent: convSpent, count, lastTime });
  }
  scan.finish.push((kept) => {
    for (const { child, row, from, to } of agSubLinks) {
      // A subagent's conversation takes its type as its role.
      agWindows.get(child)?.role(row.name);
      const found = agTokens.get(child);
      row.wall_ms += Math.max(0, Math.max(to, found?.lastTime ?? 0) - from);
      if (!found) continue;
      found.count.subagentIs(row.name);
      if (kept(found.project, found.session)) creditAll(row, found.spent);
    }
  });
}

export const antigravity: Reader = { agent: 'antigravity', read };

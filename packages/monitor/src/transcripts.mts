// The transcript of a worker's session on any agent, for the scorers: Claude Code's as it is, another agent's as the lines Claude Code
// would have written for the same messages, tool calls and results (scorers/transcript.mts and condense() of score.mts read them). A worker
// writes its own transcripts, so each file is read through no link or FIFO, and no database a worker wrote is opened.
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import type { Agent } from '@cedarloom/hosts/registry';
import { antigravityFolders, claudeProjects, codexSessions, copilotSessions } from '@cedarloom/shared/state';
import { sqlite, workspace } from './scan/antigravity.mts';
import { files, parsed, readObject } from './scan/files.mts';

type Env = Record<string, string | undefined>;
type Fields = Record<string, unknown>;
type Tool = { name: string; input: Fields };
type Path = (file: unknown) => string;
const SESSION = /^[\w-]{1,100}$/;

const fields = (value: unknown): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {});
const list = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fields) : []);
const str = (value: unknown) => (typeof value === 'string' ? value : '');
const records = (text: string) => text.split('\n').map((line) => fields(parsed(line)));

// The Claude Code lines of a session: cwd is its working folder, '' while unknown.
function writer(cwd = '') {
  const lines: string[] = [];
  const open = new Map<string, number>();
  const line = (type: 'user' | 'assistant', content: Fields[]) => { lines.push(JSON.stringify({ type, cwd, message: { role: type, content } })); };
  return {
    cwd: (folder: unknown) => { cwd = str(folder) || cwd; },
    path: (file: unknown) => (str(file) && cwd ? resolve(cwd, str(file)) : str(file)),
    say: (type: 'user' | 'assistant', text: string) => { if (text.trim()) line(type, [{ type: 'text', text }]); },
    // One call of the agent can stand for several tools, whose results are the same one.
    call: (id: string, tools: Tool[]) => { open.set(id, tools.length); tools.forEach((tool, i) => line('assistant', [{ type: 'tool_use', id: `${id}.${i}`, ...tool }])); },
    result: (id: string, error: boolean, content: string) => { for (let i = 0; i < (open.get(id) ?? 0); i++) line('user', [{ type: 'tool_result', tool_use_id: `${id}.${i}`, is_error: error, content: i ? '' : content }]); },
    // undefined for a file that holds no message or call: its format is not the one read here.
    text: () => (lines.length ? lines.join('\n') : undefined),
  };
}

// The text of a regular file, undefined when it is gone, a link or unreadable.
function plain(file: string): string | undefined {
  let fd: number;
  try { fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch (e) { if (!(e as NodeJS.ErrnoException).code) throw e; return undefined; }
  try { return fstatSync(fd).isFile() ? readFileSync(fd, 'utf8') : undefined; } finally { closeSync(fd); }
}

// The transcript of a Claude Code session id in Claude Code's projects folders (claudeProjects), or undefined. A job's folder is the
// worker's: one it made unreadable is skipped, and so is a project folder in it that is a link. In any folder a link, or a FIFO that
// would hang the read, is no transcript.
function claude(env: Env, id: string): string | undefined {
  const [config, ...jobs] = claudeProjects(env);
  for (const projects of [config, ...jobs]) {
    let folders: string[];
    try {
      folders = projects === config ? readdirSync(projects) : readdirSync(projects, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT' || projects !== config) continue; throw e; }
    for (const folder of folders) {
      let fd: number;
      try { fd = openSync(join(projects, folder, `${id}.jsonl`), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch (e) {
        if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(String((e as NodeJS.ErrnoException).code)) || projects !== config) continue;
        throw e;
      }
      try { if (fstatSync(fd).isFile()) return readFileSync(fd, 'utf8'); } finally { closeSync(fd); }
    }
  }
  return undefined;
}

// The edits of a patch in the apply_patch format, one per file.
function patched(patch: string, path: Path): Tool[] {
  return patch.split(/^\*\*\* (?=(?:Add|Update|Delete) File: )/m).slice(1).map((part) => {
    const [head = '', ...body] = part.split('\n');
    const side = (sign: string) => body.filter((l) => l.startsWith(sign)).map((l) => l.slice(1)).join('\n');
    const file = { file_path: path(head.slice(head.indexOf(': ') + 2).trim()) };
    return head.startsWith('Add') ? { name: 'Write', input: { ...file, content: side('+') } } : { name: 'Edit', input: { ...file, old_string: side('-'), new_string: side('+') } };
  });
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\n': '' };
const unescaped = (text: string) => text.replace(/\\(?:u\{(1?[\da-fA-F]{1,5})\}|u([\da-fA-F]{4})|x([\da-fA-F]{2})|([^]))/g, (_, a?: string, b?: string, c?: string, d = '') => {
  const code = a ?? b ?? c;
  return code === undefined ? ESCAPES[d] ?? d : String.fromCodePoint(parseInt(code, 16));
});
// The string literals of a JavaScript text in order, each with the code before it.
// shortcut: a quote in a comment or a regular expression reads as a literal's start; parse the code once such scripts misread.
function literals(code: string): { before: string; value: string }[] {
  return [...code.matchAll(/"(?:[^"\\\n]|\\[^])*"|'(?:[^'\\\n]|\\[^])*'|`(?:[^`\\]|\\[^])*`/g)].map((m) => {
    // Enough for a key and String.raw; a key in quotes is a literal of its own.
    const before = code.slice(Math.max(0, m.index - 40), m.index), body = m[0].slice(1, -1);
    return { before, value: /String\.raw\s*$/.test(before) ? body : unescaped(body) };
  });
}

// The tool calls of a Codex exec call, whose input is a script: the commands and the patches it names as string literals, in their order.
function scripted(code: string, path: Path): Tool[] {
  const found = literals(code), COMMAND = /\bcmd["']?\s*:\s*(?:String\.raw\s*)?$/;
  const isPatch = (value: string) => value.trimStart().startsWith('*** Begin Patch');
  const named = found.some((l) => COMMAND.test(l.before) || isPatch(l.value));
  const tools = found.flatMap(({ before, value }): Tool[] => {
    if (isPatch(value)) return patched(value, path);
    return (named ? COMMAND.test(before) : /\s/.test(value)) ? [{ name: 'Bash', input: { command: value } }] : [];
  });
  return tools.length ? tools : [{ name: 'Bash', input: { command: code } }];
}

function codexTools(p: Fields, path: Path): Tool[] {
  const name = str(p['name']), input = str(p['input']), args = fields(parsed(p['arguments']));
  if (name === 'exec') return scripted(input, path);
  if (name === 'apply_patch') return patched(input || str(args['input']), path);
  if (name === 'exec_command' || name === 'shell' || name === 'shell_command') {
    const command = args['cmd'] ?? args['command'];
    // The shell tool takes the program's arguments, the script last.
    return [{ name: 'Bash', input: { command: str(Array.isArray(command) ? command.at(-1) : command) } }];
  }
  return [{ name: name === 'spawn_agent' ? 'Agent' : name, input: input ? { input } : args }];
}

// A Codex rollout. A wait or a write to a running command polls it and is no call of its own.
function codex(text: string): string | undefined {
  const out = writer();
  for (const { type, payload } of records(text)) {
    const p = fields(payload), id = str(p['call_id']);
    if (type === 'session_meta' || type === 'turn_context') out.cwd(p['cwd']);
    if (type !== 'response_item') continue;
    if (p['type'] === 'message' && (p['role'] === 'user' || p['role'] === 'assistant')) {
      // The instruction files and the environment Codex puts in as user messages are not the user's.
      out.say(p['role'], list(p['content']).map((c) => str(c['text'])).filter((t) => p['role'] === 'assistant' || !/^\s*(?:<(?:environment_context|user_instructions)>|# AGENTS\.md instructions)/.test(t)).join('\n'));
    } else if (p['type'] === 'function_call' || p['type'] === 'custom_tool_call') {
      if (!['wait', 'write_stdin'].includes(str(p['name']))) out.call(id, codexTools(p, out.path));
    } else if (p['type'] === 'function_call_output' || p['type'] === 'custom_tool_call_output') {
      const said = str(p['output']) || list(p['output']).map((c) => str(c['text'])).join('\n');
      out.result(id, /^Script failed|^(?:.*\n){0,5}(?:Process exited with code|Exit code:) [1-9]/.test(said), said);
    }
  }
  return out.text();
}

function antigravityTool({ name, args }: Fields, path: Path): Tool {
  const a = fields(args), file = { file_path: path(a['Path']) };
  const edit = (e: Fields) => ({ old_string: str(e['Target']), new_string: str(e['Replacement']) });
  if (name === 'run_command') return { name: 'Bash', input: { command: str(a['CommandLine']) } };
  if (name === 'write_file') return { name: 'Write', input: { ...file, content: str(a['Content']) } };
  if (name === 'edit_file') return Array.isArray(a['Edits']) ? { name: 'MultiEdit', input: { ...file, edits: list(a['Edits']).map(edit) } } : { name: 'Edit', input: { ...file, ...edit(a) } };
  if (name === 'read_file') return { name: 'Read', input: { ...a, ...file } };
  return { name: name === 'invoke_subagent' ? 'Agent' : str(name), input: a };
}

// An Antigravity conversation: the GENERIC steps after a model response are the results of its tool calls, in their order.
function antigravity(text: string, folder: string | undefined): string | undefined {
  const out = writer(folder);
  let open: string[] = [], n = 0;
  for (const step of records(text)) {
    if (step['type'] === 'USER_INPUT') out.say('user', str(step['content']));
    else if (step['type'] === 'PLANNER_RESPONSE') {
      out.say('assistant', str(step['content']));
      open = list(step['tool_calls']).map((call) => {
        const id = `call-${n++}`;
        // manage_task only polls a running command.
        out.call(id, call['name'] === 'manage_task' ? [] : [antigravityTool(call, out.path)]);
        return id;
      });
    } else if (step['type'] === 'GENERIC') {
      const said = str(step['error']) || str(step['content']);
      out.result(open.shift() ?? '', step['status'] === 'ERROR' || /^Command exited with code [1-9]/m.test(said.slice(0, 500)), said);
    }
  }
  return out.text();
}

function antigravityTranscript(env: Env, id: string): string | undefined {
  const [home, ...jobs] = antigravityFolders(env);
  const log = join('.system_generated', 'logs', 'transcript_full.jsonl');
  const own = plain(join(home, 'brain', id, log));
  if (own !== undefined) return antigravity(own, workspace(sqlite(), join(home, 'conversations', `${id}.db`)));
  for (const root of jobs) {
    // Through real folders only (files), and its workspace is the job's worktree, as scan/antigravity.mts reads both.
    if (!files(join(root, 'brain')).includes(join(id, log))) continue;
    const text = plain(join(root, 'brain', id, log));
    if (text !== undefined) return antigravity(text, str(readObject(join(root, '..', '..', '..', 'job.json'))?.worktree));
  }
  return undefined;
}

// The tools of OpenCode and Copilot CLI by the Claude Code tool they stand for; any other keeps its name and input.
const NAMES: Record<string, string> = { bash: 'Bash', shell: 'Bash', powershell: 'Bash', write: 'Write', create: 'Write', edit: 'Edit', str_replace_editor: 'Edit', read: 'Read', view: 'Read', task: 'Agent', subagent: 'Agent', skill: 'Skill' };
function namedTools(tool: string, raw: unknown, path: Path): Tool[] {
  const input = fields(raw);
  if (tool === 'patch' || tool === 'apply_patch') return patched(str(raw) || str(input['patchText'] ?? input['patch'] ?? input['input']), path);
  const name = NAMES[tool] ?? tool;
  if (name === 'Bash') return [{ name, input: { command: str(input['command']) } }];
  const file = { file_path: path(input['path']) };
  if (name === 'Write') return [{ name, input: { ...file, content: str(input['content'] ?? input['file_text']) } }];
  if (name === 'Edit') return [{ name, input: { ...file, old_string: str(input['oldString'] ?? input['old_str']), new_string: str(input['newString'] ?? input['new_str']) } }];
  return [{ name, input: name === 'Read' ? { ...input, ...file } : input }];
}

// A session of the user's own OpenCode database. A job's private one is not opened, as a worker wrote it (scan/opencode.mts).
function opencode(env: Env, id: string): string | undefined {
  const data = env['XDG_DATA_HOME'];
  const file = join(data && isAbsolute(data) ? data : join(env['HOME'] || homedir(), '.local', 'share'), 'opencode', 'opencode.db');
  try {
    const db = new (sqlite())(file, { readOnly: true });
    try {
      const out = writer(str(db.prepare('select directory from session_v2 where id = ?').get(id)?.['directory']));
      const partsOf = db.prepare('select data from session_part where message_id = ? order by ordinal');
      for (const row of db.prepare("select id, type, data from session_message where session_id = ? and type in ('user', 'assistant') order by seq").all(id)) {
        const message = fields(parsed(row['data']));
        if (row['type'] === 'user') out.say('user', str(message['text']));
        // A session moved from version 1 has its parts in the message's content.
        for (const [i, part] of [...partsOf.all(str(row['id'])).map((p) => fields(parsed(p['data']))), ...list(message['content'])].entries()) {
          if (part['type'] === 'text') out.say('assistant', str(part['text']));
          if (part['type'] !== 'tool') continue;
          const state = fields(part['state']), call = `${str(row['id'])}-${i}`;
          out.call(call, namedTools(str(part['name']), state['input'], out.path));
          out.result(call, state['status'] === 'error' || Number(fields(state['metadata'])['exit'] ?? 0) !== 0, str(fields(state['error'])['message']) || list(state['content']).map((c) => str(c['text'])).join('\n'));
        }
      }
      return out.text();
    } finally { db.close(); }
  } catch (e) {
    if ((e as { code?: unknown }).code !== 'ERR_SQLITE_ERROR') throw e;
    return undefined;
  }
}

// The event log of a Copilot CLI session, in the events its SDK documents
// (https://github.com/github/copilot-sdk/blob/main/docs/features/streaming-events.md).
function copilot(text: string): string | undefined {
  const out = writer();
  for (const event of records(text)) {
    const data = fields(event['data']), id = str(data['toolCallId']);
    // A subagent's events name it: its work is one call of the session.
    if (event['agentId'] !== undefined) continue;
    if (event['type'] === 'session.start') out.cwd(fields(data['context'])['cwd']);
    else if (event['type'] === 'user.message') out.say('user', str(data['content']));
    else if (event['type'] === 'assistant.message') out.say('assistant', str(data['content']));
    else if (event['type'] === 'tool.execution_start') out.call(id, namedTools(str(data['toolName']), data['arguments'], out.path));
    else if (event['type'] === 'tool.execution_complete') out.result(id, data['success'] === false, str(fields(data['error'])['message']) || str(fields(data['result'])['content']));
  }
  return out.text();
}

/** The transcript of a session id of agent as Claude Code lines; undefined when it is gone or cannot be read. */
export function transcriptOf(env: Env, id: string, agent: Agent): string | undefined {
  if (!SESSION.test(id)) return undefined;
  if (agent === 'claude') return claude(env, id);
  if (agent === 'antigravity') return antigravityTranscript(env, id);
  if (agent === 'opencode') return opencode(env, id);
  if (agent === 'copilot') {
    const text = plain(join(copilotSessions(env), id, 'events.jsonl'));
    return text === undefined ? undefined : copilot(text);
  }
  for (const root of codexSessions(env)) {
    const file = files(root).find((f) => f.endsWith(`-${id}.jsonl`));
    const text = file === undefined ? undefined : plain(join(root, file));
    if (text !== undefined) return codex(text);
  }
  return undefined;
}

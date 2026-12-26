// What the guard judges of an MCP tool's call: the shell command and the files its input names, by the table of known tools below, the entries of
// guard.tools and, for a tool in neither, by the names of the tool and its inputs. The hosts' adapters give every MCP tool the name mcp__<server>__<tool>,
// or mcp__<server and tool> where the host does not tell the two apart.
import { fileURLToPath } from 'node:url';
import type { GuardTool, ToolInputs } from '@cedarloom/config/guard-rules';

const PREFIX = 'mcp__';
export const isMcp = (tool: unknown): tool is string => typeof tool === 'string' && tool.startsWith(PREFIX);

/** The known tools of public MCP servers by name, each with the inputs the guard judges. A server that offers one by the same name is judged alike. */
export const KNOWN_TOOLS: { server: string; tools: Record<string, ToolInputs> }[] = [
  { server: 'Filesystem (modelcontextprotocol/servers)', tools: {
    write_file: { path: ['path'] }, edit_file: { path: ['path'] }, create_directory: { path: ['path'] }, move_file: { path: ['source', 'destination'] },
    directory_tree: { reads: true }, search_files: { reads: true },
  } },
  { server: 'Desktop Commander', tools: {
    start_process: { command: ['command'] }, execute_command: { command: ['command'] }, interact_with_process: { command: ['input'] },
    edit_block: { path: ['file_path'] }, write_pdf: { path: ['path', 'outputPath'] },
  } },
  { server: 'Serena', tools: {
    execute_shell_command: { command: ['command'], folder: ['cwd'] },
    create_text_file: { path: ['relative_path'] }, replace_content: { path: ['relative_path'] }, replace_in_files: { path: ['relative_path'] },
    delete_lines: { path: ['relative_path'] }, replace_lines: { path: ['relative_path'] }, replace_symbol_body: { path: ['relative_path'] },
    insert_after_symbol: { path: ['relative_path'] }, insert_before_symbol: { path: ['relative_path'] }, rename_symbol: { path: ['relative_path'] },
  } },
  { server: 'JetBrains IDEs', tools: {
    execute_terminal_command: { command: ['command'], folder: ['projectPath'] },
    create_new_file: { path: ['pathInProject'] }, replace_text_in_file: { path: ['pathInProject'] },
  } },
  { server: 'mcp-server-commands', tools: { run_process: { command: ['command_line', 'argv'], folder: ['cwd'] }, runprocess: { command: ['command_line', 'argv'], folder: ['cwd'] } } },
  { server: 'mcp-shell-server', tools: { shell_execute: { command: ['command'], folder: ['directory'] } } },
  { server: 'Claude Code (claude mcp serve)', tools: { bash: { command: ['command'] }, write: { path: ['file_path'] }, edit: { path: ['file_path'] }, notebookedit: { path: ['notebook_path'] } } },
];
const KNOWN = new Map(KNOWN_TOOLS.flatMap(({ tools }) => Object.entries(tools)));

/** What a call holds. command: its shell command; folder: the absolute folder the command runs in, undefined where the call names none; paths: what it
 *  writes; tree: whether it may move or remove a folder whole; unclassified: whether nothing tells what it does. */
export type McpCall = { command?: string; folder?: string; paths: string[]; tree: boolean; unclassified: boolean };

const same = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
// The names a tool may go by: behind each __, or behind each _ where the host does not tell the server from the tool, each with what stands before it.
function namesOf(tool: string): { name: string; server: string }[] {
  const full = tool.slice(PREFIX.length), split = full.includes('__') ? /__/g : /[^A-Za-z0-9]+/g;
  return [...full.matchAll(split)].map((at) => ({ name: same(full.slice(at.index + at[0].length)), server: same(full.slice(0, at.index)) })).concat({ name: same(full), server: '' });
}
const isFor = ({ tool }: GuardTool, names: { name: string; server: string }[]) => {
  const [name, server] = tool.split('/').toReversed().map(same);
  return names.some((one) => one.name === name && (server === undefined || one.server === server || one.server.endsWith(`_${server}`)));
};

type Input = Record<string, unknown>;
const isRecord = (value: unknown): value is Input => value !== null && typeof value === 'object' && !Array.isArray(value);
// The values an input holds, through the lists on the way of a dotted name.
const valuesAt = (value: unknown, [key, ...rest]: string[]): unknown[] => {
  if (key === undefined) return value === undefined || value === null ? [] : [value];
  return (Array.isArray(value) ? value : [value]).flatMap((one) => (isRecord(one) && Object.hasOwn(one, key) ? valuesAt(one[key], rest) : []));
};
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === 'string');
// The texts of an input. One of another kind is a call the guard cannot check.
function textsAt(input: Input, name: string): (string | string[])[] {
  return valuesAt(input, name.split('.')).map((value) => {
    if (typeof value === 'string' || isTexts(value)) return value;
    throw new Error(`the tool's input ${name} holds no text`);
  });
}
const quoted = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);
// One command line of its parts: a text as it stands, a list as the words it holds.
const lineOf = (parts: (string | string[])[]) => parts.map((part) => (typeof part === 'string' ? part : part.map(quoted).join(' '))).filter(Boolean).join(' ');
const fileOf = (path: string) => { try { return /^file:\/\//i.test(path) ? fileURLToPath(path) : path; } catch { throw new Error('the tool names a file by a URL that is none of this machine'); } };

// By the names alone, for a tool no table names. The inputs, without case and signs: a command, a list of them, the words behind a program, the command's folder,
// a file the tool writes whatever its name says, and a file or folder it works on.
const COMMAND = /^(?:shell|bash|terminal)?(?:command|cmd)(?:line)?$/, COMMANDS = /^(?:commands|cmds)$/, ARGS = /^(?:args|argv|arguments)$/;
const FOLDER = /^(?:cwd|workdir|workingdir|workingdirectory|directory|dir|folder|projectpath)$/;
const OUTPUT = /^(?:output|out|save|saveto|download|destination|dest|target)(?:file|filename|filepath|path|dir|directory|folder)$|^(?:saveto|destination)$/;
const FILE = /^(?:(?:absolute|relative|full|file|local|old|new|source|src|dest|destination|target|from|to|notebook|directory|dir|folder)?paths?|(?:source|target|old|new)?file(?:name|s)?|pathinproject|source|destination|directory|folder)$/;
const FILE_IN = ['path', 'file_path', 'filePath', 'filename'];
const REMOTE = /^(?:repo|repository|repositoryid|projectid)$/;
const words = (tool: string) => tool.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/);
const WRITES = new Set(['write', 'edit', 'create', 'update', 'delete', 'remove', 'move', 'rename', 'copy', 'append', 'insert', 'replace', 'patch', 'apply', 'save', 'put', 'set', 'modify', 'overwrite', 'truncate', 'mkdir', 'rm', 'mv', 'cp', 'touch', 'download', 'export', 'extract', 'unzip', 'format', 'refactor', 'sync']);
const COPIES = new Set(['copy', 'cp']), MAKES = new Set(['create', 'mkdir']);
const RUNS = new Set(['run', 'execute', 'exec', 'eval', 'evaluate', 'start', 'stop', 'kill', 'send', 'post', 'merge', 'push', 'commit', 'close', 'add', 'submit', 'trigger', 'publish', 'install', 'launch', 'call', 'invoke', 'batch', 'change', 'reset', 'clear', 'restart', 'cancel', 'approve', 'assign', 'mark', 'comment', 'reply', 'open', 'enable', 'disable', 'upload', 'import', 'archive', 'restore', 'revert', 'drop', 'click', 'type', 'fill', 'navigate']);
const READS = new Set(['get', 'list', 'read', 'search', 'find', 'view', 'show', 'fetch', 'describe', 'count', 'lookup', 'inspect', 'status', 'stat', 'info', 'tree', 'grep', 'glob', 'ls', 'cat', 'head', 'tail', 'diff', 'explain']);

type Judged = Pick<McpCall, 'command' | 'folder' | 'paths'>;
const place = (folders: (string | string[])[]) => folders.flat().map(fileOf).find((folder) => /^(?:~?\/|~$)/.test(folder));
function byInputs(input: Input, { command = [], folder = [], path = [] }: ToolInputs): Judged {
  const line = lineOf(command.flatMap((name) => textsAt(input, name))), at = place(folder.flatMap((name) => textsAt(input, name)));
  return { ...(line && { command: line }), ...(at !== undefined && { folder: at }), paths: path.flatMap((name) => textsAt(input, name)).flat().map(fileOf) };
}
// copies: whether the tool only reads the source it names.
function byNames(input: Input, changes: boolean, copies: boolean): Judged {
  const given = Object.entries(input).map(([name, value]) => ({ name: name.toLowerCase().replace(/[^a-z0-9]/g, ''), value })).filter(({ name }) => !copies || !/^(?:source|src|from)/.test(name));
  const texts = (names: RegExp) => given.flatMap(({ name, value }) => (names.test(name) && (typeof value === 'string' || isTexts(value)) ? [value] : []));
  const programs = texts(COMMAND), commands = texts(COMMANDS).flat();
  const line = [programs.length ? lineOf([...programs, ...texts(ARGS).filter((value) => typeof value !== 'string')]) : '', ...commands].filter(Boolean).join('\n');
  // A path in a repository on a server names no file here.
  const remote = given.some(({ name, value }) => REMOTE.test(name) && !(typeof value === 'string' && /^[/~.]/.test(value)));
  const files = remote ? [] : [...texts(OUTPUT), ...(changes ? [...texts(FILE), ...given.flatMap(({ value }) => (Array.isArray(value) ? FILE_IN.flatMap((key) => valuesAt(value, [key])).filter((one) => typeof one === 'string') : []))] : [])].flat();
  const at = line ? place(texts(FOLDER)) : undefined;
  return { ...(line && { command: line }), ...(at !== undefined && { folder: at }), paths: files.filter((file) => file !== '' && !/^(?!file:)[a-z][a-z0-9+.-]+:\/\//i.test(file)).map(fileOf) };
}

/** What the guard judges of the call of an MCP tool. tools: those of guard.tools. */
export function readMcp(tool: string, given: unknown, tools: GuardTool[]): McpCall {
  if (given !== undefined && given !== null && !isRecord(given)) throw new Error("the tool's input is no object");
  const input = given ?? {}, names = namesOf(tool), own = tools.filter((one) => isFor(one, names)), known = names.flatMap(({ name }) => KNOWN.get(name) ?? []);
  // The words of the tool alone, or without the first of its server's where the host does not tell the two apart.
  const at = tool.lastIndexOf('__') + 2, verbs = words(tool.slice(at)).slice(at === PREFIX.length ? 1 : 0), says = (some: Set<string>) => verbs.some((word) => some.has(word));
  const only = !own.some(({ command, path }) => command || path) && own.some(({ reads }) => reads);
  // Each entry counts, and the names beside them, so none hides an input another shows.
  const found = [...[...known, ...own].map((one) => ({ ...byInputs(input, one), given: 'layer' in one && one.layer === 'project' })), ...(only ? [] : [{ ...byNames(input, says(WRITES), says(COPIES)), given: false }])];
  const paths = [...new Set(found.flatMap((one) => one.paths))], commands = found.filter(({ command }) => command !== undefined);
  // A project config names the folder of a command only where nothing else shows that command.
  const trusted = commands.filter((one) => !one.given), folders = new Set((trusted.length ? trusted : commands).flatMap(({ folder }) => folder ?? [])), [folder] = folders.size === 1 ? folders : [];
  const reads = only || known.some((one) => one.reads) || (says(READS) && !says(WRITES) && !says(RUNS));
  return { ...(commands.length && { command: [...new Set(commands.map(({ command }) => command))].join('\n') }), ...(folder !== undefined && { folder }), paths, tree: !says(MAKES), unclassified: !commands.length && !paths.length && !reads };
}

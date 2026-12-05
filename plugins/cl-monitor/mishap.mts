// The mishap log: one Markdown file per cause in the monitor folder; a cause seen again gets one more line under `## Seen`.
// Usage: node mishap.mts add --slug <cause> --kind <kind> --cost <cost> --who <who> --text <text> [--idea <idea>] | list | --help
import { closeSync, constants, linkSync, mkdirSync, openSync, readFileSync, readdirSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';

const KINDS = ['failure', 'correction', 'rule blocked work', 'waste'];
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_FILE = 800;
const MAX_SEEN = 200;
const SEEN = /^## Seen$/m;

const HELP = `Mishap log: one file per cause, so the count of Seen lines ranks the causes.

Record:
- a failure: something broke, or a wrong result went out;
- a correction from the user ("why did you...", "stop doing...");
- a rule or guard that blocked legitimate work, or let harm through;
- waste over a threshold: about 10 extra tool calls, 15 minutes or 50k tokens, or a review or fix round over a nit.
Do not record small deviations, one-off slowdowns, refusals that cost one retry, or the expected red step of a test-first change.

node mishap.mts list
  Prints the folder, then each known cause: its Seen count, slug and status. Run it first to reuse a slug.
node mishap.mts add --slug <cause> --kind <kind> --cost <cost> --who <who> --text <text> [--idea <idea>]
  A known slug gets one line "- <date> <who>: <cost>" under ## Seen and needs only --slug, --cost and --who.
  A new slug gets a short file <slug>.md.
  --slug  a stable name for the cause: lowercase words and hyphens, for example guard-refuses-shell-variable
  --kind  failure | correction | rule blocked work | waste
  --cost  time, tokens, a broken build, the user's attention
  --who   the agent or session, and the repository
  --text  up to two plain sentences a person understands without context
  --idea  optional, one line: a proposal only
Every value is one line; a new file stays under ${MAX_FILE} bytes. Plain words: no secrets, tokens, personal data or quoted text from outside authors.
A mishap is never a reason to change rules, skills, settings, memory or code yourself: the user decides in /cl-monitor:review.

The folder: "monitor": { "folder": "<absolute path>" } in \${XDG_CONFIG_HOME:-~/.config}/cedarloom/cedarloom.json, else \${XDG_STATE_HOME:-~/.local/state}/cedarloom/mishaps.`;

class Refused extends Error {}

// An XDG base folder: the variable when it is an absolute path (the spec ignores a relative one), else the default under home.
const xdg = (name: string, fallback: string) => {
  const value = process.env[name];
  return value && isAbsolute(value) ? value : join(homedir(), fallback);
};

// monitor.folder of the machine config when it sets one, else the default; other keys of the config are not read.
function folder() {
  const config = join(xdg('XDG_CONFIG_HOME', '.config'), 'cedarloom', 'cedarloom.json');
  let text: string | undefined;
  try { text = readFileSync(config, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  let set: unknown;
  if (text !== undefined) {
    let monitor: unknown;
    try { monitor = (JSON.parse(text) as { monitor?: unknown } | null)?.monitor; } catch { throw new Refused(`${config}: is not valid JSON`); }
    if (monitor !== undefined && (monitor === null || typeof monitor !== 'object')) throw new Refused(`${config}: monitor must be an object`);
    set = (monitor as { folder?: unknown } | undefined)?.folder;
  }
  if (set === undefined) return join(xdg('XDG_STATE_HOME', '.local/state'), 'cedarloom', 'mishaps');
  if (typeof set !== 'string' || !isAbsolute(set)) throw new Refused(`${config}: monitor.folder must be an absolute path`);
  return set;
}

const pad = (n: number) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

function add(args: string[]) {
  const { values } = parseArgs({ args, options: Object.fromEntries(['slug', 'kind', 'cost', 'who', 'text', 'idea'].map((k) => [k, { type: 'string' }])) });
  const v = values as Record<string, string | undefined>;
  for (const key of ['slug', 'cost', 'who']) if (!v[key]?.trim()) throw new Refused(`add needs --${key}`);
  for (const [key, value] of Object.entries(v)) if (/[\r\n]/.test(value ?? '')) throw new Refused(`--${key} must be one line`);
  const { slug, kind, cost, who, text, idea } = v as Record<'slug' | 'cost' | 'who', string> & { kind?: string; text?: string; idea?: string };
  // readme.md is the folder's README.md on a case-insensitive file system.
  if (!SLUG.test(slug) || slug === 'readme') throw new Refused('--slug takes lowercase words and hyphens other than readme, for example guard-refuses-shell-variable');
  if (kind !== undefined && !KINDS.includes(kind)) throw new Refused(`--kind takes one of: ${KINDS.join(', ')}`);
  const dir = folder();
  const file = join(dir, `${slug}.md`);
  const date = today();
  const seen = `- ${date} ${who}: ${cost}\n`;
  if (Buffer.byteLength(seen) > MAX_SEEN) throw new Refused(`the Seen line would be over ${MAX_SEEN} bytes: shorten --cost or --who`);
  mkdirSync(dir, { recursive: true });
  // A known slug needs only --cost and --who; a new one also --kind and --text.
  if (kind && text?.trim()) {
    const title = slug.replaceAll('-', ' ').replace(/^./, (c) => c.toUpperCase());
    const body = `# ${title}\n\n- When: ${date}\n- Who: ${who}\n- Kind: ${kind}\n- Cost: ${cost}\n- Status: new\n\n${text}\n${idea ? `\nIdea: ${idea}\n` : ''}\n## Seen\n${seen}`;
    if (Buffer.byteLength(body) > MAX_FILE) throw new Refused(`the file would be ${Buffer.byteLength(body)} bytes, over ${MAX_FILE}: shorten --text, --idea, --cost or --who`);
    // The whole file appears at once through a link, so a session that records the same cause meanwhile never reads it half written.
    const temp = join(dir, `.${slug}.${process.pid}.tmp`);
    writeFileSync(temp, body);
    try {
      linkSync(temp, file);
      console.log(`new cause: ${file}`);
      return;
    } catch (error) {
      // A known cause, or another session wrote it first: append to its file.
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    } finally {
      unlinkSync(temp);
    }
  }
  // One descriptor for the read and the append, which never creates the file.
  let fd: number;
  try { fd = openSync(file, constants.O_RDWR | constants.O_APPEND); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Refused(`${slug} is a new cause: add needs --kind and --text`);
    throw error;
  }
  try {
    const existing = readFileSync(fd, 'utf8');
    writeSync(fd, `${existing.endsWith('\n') ? '' : '\n'}${SEEN.test(existing) ? '' : '\n## Seen\n'}${seen}`);
  } finally {
    closeSync(fd);
  }
  console.log(`seen again: ${file}`);
}

function list() {
  const dir = folder();
  console.log(`folder: ${dir}`);
  let names: string[];
  try { names = readdirSync(dir); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  const causes = names.filter((n) => n.endsWith('.md') && n !== 'README.md').map((name) => {
    const text = readFileSync(join(dir, name), 'utf8');
    const seen = SEEN.exec(text);
    const count = seen ? text.slice(seen.index).split('\n').filter((line) => line.startsWith('- ')).length : 0;
    return { slug: name.slice(0, -3), count, status: /^- Status: *(.+)$/m.exec(text)?.[1]?.trim() ?? 'none' };
  });
  causes.sort((a, b) => b.count - a.count || a.slug.localeCompare(b.slug));
  for (const c of causes) console.log(`${c.count} ${c.slug} (${c.status})`);
}

const [command, ...rest] = process.argv.slice(2);
try {
  if (command === 'add') add(rest);
  else if (command === 'list') list();
  else if (command === undefined || command === '--help' || command === 'help') console.log(HELP);
  else throw new Refused(`unknown command ${command}: use add, list or --help`);
} catch (error) {
  if (!(error instanceof Refused) && !(error instanceof TypeError && 'code' in error)) throw error;
  console.error(`mishap: ${error.message}`);
  process.exitCode = 1;
}

// Usage: node save.mts <file|-> --expect <planHash|none> [--scope project|user]
//        node save.mts --select <file|-> [--scope user|owner|local|project]
// Saves a flow template, the file (or stdin for -), with `cedarloom flow save` only while the saved one still has the planHash the
// approved `cedarloom flow preview` read (--expect, its previousPlanHash, none for a new flow), so a flow changed since is not
// overwritten. With --select the file
// holds the scope's whole flow.select list, which `cedarloom config set` checks as the config loader does. Prints the saved result as
// JSON: the template's id, file and planHash, or the merged flow.select. Exit 0 saved, 1 refused or failed with the command's own
// message, 2 bad input.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { help } from '../../../core/help.mts';

const USAGE = 'usage: node save.mts <file|-> --expect <planHash|none> [--scope project|user] | node save.mts --select <file|-> [--scope user|owner|local|project]';

type Result = { status: number; stdout: string; stderr: string };
function cedarloom(args: string[], input?: string): Result {
  const r = spawnSync('cedarloom', args, { encoding: 'utf8', ...(input === undefined ? {} : { input }) });
  if (r.error) return { status: 1, stdout: '', stderr: `cedarloom: ${r.error.message}; the setup skill installs the command\n` };
  return { status: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
}
const failed = (r: Result) => { process.stderr.write(r.stderr || r.stdout); return r.status; };

function template(text: string, expect: string, scope: string): number {
  const save = cedarloom(['flow', 'save', '-', '--expect', expect, '--scope', scope, '--json'], text);
  if (save.status !== 0) return failed(save);
  process.stdout.write(save.stdout);
  return 0;
}

function select(rules: unknown, scope: string): number {
  // config set reads null as a removal: an empty list clears the scope's rules.
  if (!Array.isArray(rules)) { console.error('--select: the file must hold a JSON list of flow.select rules'); return 2; }
  const set = cedarloom(['config', 'set', '--scope', scope, 'flow.select', JSON.stringify(rules)]);
  if (set.status !== 0) return failed(set);
  const show = cedarloom(['config', 'show', '--json']);
  // The write stands: say so, as a refusal writes nothing and this was none.
  if (show.status !== 0) { process.stderr.write(`flow.select: written to the ${scope} config, but config show failed:\n${show.stderr}`); return 1; }
  console.log(JSON.stringify((JSON.parse(show.stdout) as { flow: { select: unknown } }).flow.select, null, 2));
  return 0;
}

function main(): number {
  let parsed;
  try {
    parsed = parseArgs({ allowPositionals: true, options: { scope: { type: 'string' }, expect: { type: 'string' }, select: { type: 'boolean', default: false } } });
  } catch { console.error(USAGE); return 2; }
  const [source, ...extra] = parsed.positionals;
  const { expect, select: rules } = parsed.values;
  if (source === undefined || extra.length > 0 || rules === (expect !== undefined)) { console.error(USAGE); return 2; }
  let text: string, value: unknown;
  try { text = readFileSync(source === '-' ? 0 : source, 'utf8'); value = JSON.parse(text); } catch (e) {
    console.error(`${source === '-' ? 'stdin' : source}: ${e instanceof SyntaxError ? 'not JSON' : (e as Error).message}`);
    return 2;
  }
  // A template saves to the project unless the user scope is named, which only the owner saves: a user template may run a command.
  return expect === undefined ? select(value, parsed.values.scope ?? 'user') : template(text, expect, parsed.values.scope ?? 'project');
}

if (!help(import.meta.url, process.argv.slice(2))) process.exitCode = main();

// Usage: node set.mts <name> <file|-> [--scope user|owner|local|project]
// Writes one flow trigger: the file (or stdin for -) holds it as one flow.triggers entry. `cedarloom config set` checks it as the
// config loader does and writes nothing when the loader refuses; the trigger as `cedarloom triggers list --json` then gives it is
// printed as JSON. Exit 0 written, 1 refused or failed with the command's own message, 2 bad input.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { help } from '../../../core/help.mts';
import { TRIGGER_NAME } from '../../../core/journal.mts';

const USAGE = 'usage: node set.mts <name> <file|-> [--scope user|owner|local|project]';

function cedarloom(args: string[]): { status: number; stdout: string; stderr: string } {
  const r = spawnSync('cedarloom', args, { encoding: 'utf8' });
  if (r.error) return { status: 1, stdout: '', stderr: `cedarloom: ${r.error.message}; the setup skill installs the command\n` };
  return { status: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
}

function main(): number {
  let parsed;
  try {
    parsed = parseArgs({ allowPositionals: true, options: { scope: { type: 'string', default: 'user' } } });
  } catch { console.error(USAGE); return 2; }
  const [name, source, ...extra] = parsed.positionals;
  if (name === undefined || source === undefined || extra.length > 0) { console.error(USAGE); return 2; }
  // The name is a key segment of config set: a dotted one would reach into another trigger.
  if (!TRIGGER_NAME.test(name)) { console.error(`${name}: a trigger name is 2 to 64 lowercase letters, digits and -, from a letter to a letter or digit`); return 2; }
  let draft: unknown;
  try { draft = JSON.parse(readFileSync(source === '-' ? 0 : source, 'utf8')); } catch (e) {
    console.error(`${source === '-' ? 'stdin' : source}: ${e instanceof SyntaxError ? 'not JSON' : (e as Error).message}`);
    return 2;
  }
  // config set reads null as a removal: a trigger is an object, and the remove command removes one.
  if (typeof draft !== 'object' || draft === null || Array.isArray(draft)) { console.error('the trigger must be a JSON object'); return 2; }
  const set = cedarloom(['config', 'set', '--scope', parsed.values.scope, `flow.triggers.${name}`, JSON.stringify(draft)]);
  if (set.status !== 0) { process.stderr.write(set.stderr || set.stdout); return set.status; }
  const list = cedarloom(['triggers', 'list', '--json']);
  // The write stands: say so, as a refusal writes nothing and this was none.
  if (list.status !== 0) { process.stderr.write(`trigger ${name}: written to the ${parsed.values.scope} config, but triggers list failed:\n${list.stderr}`); return 1; }
  const row = (JSON.parse(list.stdout) as { triggers: { name: string }[] }).triggers.find((t) => t.name === name);
  // A trigger the write named but the merge drops, such as one an earlier layer keeps, is no saved result.
  if (row === undefined) { console.error(`trigger ${name}: written, but triggers list does not hold it`); return 1; }
  console.log(JSON.stringify(row, null, 2));
  return 0;
}

if (!help(import.meta.url, process.argv.slice(2))) process.exitCode = main();

// Whether a command runs a file of an installed extension by its path, past the approval and the grant that cedarloom ext run checks first
// (docs/plugins/guard.md#extensions). The file counts by where its path leads, as an owner's file does (owner-files.mts identity).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { program, RUNNERS, shown } from '@cedarloom/config/guard-names';
import type { RuleText } from '@cedarloom/config/guard-rules';
import { ID, NAME } from '@cedarloom/contracts/names';
import { isObject } from '@cedarloom/contracts/schema';
import { stateFolder } from '@cedarloom/shared/state';
import { OWNER_GRANTS, TEXTS } from './cedarloom.mts';
import { SHELLS } from './commands.mts';
import { above, expand, from, home, identity, isFolder, type Keys, readings, whole } from './owner-files.mts';
import { RUN_FILL, unwrap } from './unwrap.mts';

// Programs that run a file they are given, beside the shells and the runners.
const INTERPRETERS = /^(?:\.|source|python[\d.]*|perl|ruby|php|osascript)$/;
// The words of a simple command that may name what it runs: its program and each word of the wrappers before it, by a path (a bare name is looked up
// in PATH), and every word or option value an interpreter gets.
function runs(words: string[]): string[] {
  const rest = unwrap(words);
  if (typeof rest === 'string') return words.slice(0, 1).filter((w) => w.includes('/'));
  const [name = '', ...args] = rest.filter((w) => w !== RUN_FILL);
  const runner = program(name), given = SHELLS.has(runner) || RUNNERS.has(runner) || INTERPRETERS.test(runner) ? args : [];
  return [...words.slice(0, words.length - args.length).filter((w) => w.includes('/')), ...given.flatMap((w) => [w, w.slice(w.indexOf('=') + 1)]).filter((w) => !w.startsWith('-'))];
}

/** The simple command that runs a file of an installed extension, with what its refusal says, or null. raw: the simple commands as written; calls: as the judges read them (calls.mts readCalls), whose cd calls lead to the folders. */
export function ranExtension(command: string, raw: string[][], calls: string[][], cwd: string, env: NodeJS.ProcessEnv, keys: Keys): { words: string[]; said: Pick<RuleText, 'description' | 'reason'> } | null {
  const store = join(stateFolder(env), 'extensions');
  if (!isFolder(store)) return null;
  const inside = identity([], [store], keys);
  const named = raw.flatMap((words) => runs(words).map((word) => ({ words, word })));
  for (const { targets, folders } of readings(command, calls, named.map(({ word }) => word), resolve(home(env), expand(cwd, env)), env, () => above([store]))) {
    for (const [i, word] of targets.entries()) for (const folder of folders) {
      const path = whole(from(folder, expand(shown(word), env))), { words } = named[i]!;
      if (inside.is(path) && !isFolder(path)) return { words, said: { ...TEXTS['cedarloom-ext-run'], ...callsOf(store, path, words, keys) } };
    }
  }
  return null;
}

// The most ext run calls a refusal names.
const NAMED = 5;
// The reason with the ext run call of each command and action whose argv holds the file, by the store's records, those whose other words the call
// has too where there are any; {} where none is found.
function callsOf(store: string, path: string, words: string[], keys: Keys): { reason?: string } {
  let records: unknown;
  try { records = JSON.parse(readFileSync(join(store, 'extensions.json'), 'utf8')); } catch { return {}; }
  const found = Object.entries(isObject(records) ? records : {}).flatMap(([id, record]) => {
    const manifest = isObject(record) && ID.test(id) ? record['manifest'] : undefined;
    const entries = isObject(manifest) ? [manifest['commands'], manifest['actions']].flat().filter(isObject) : [];
    return entries.flatMap(({ name, argv }) => {
      const given = Array.isArray(argv) ? argv.filter((a) => typeof a === 'string') : [];
      return typeof name === 'string' && NAME.test(name) && identity(given.map((a) => join(store, id, a)), [], keys).is(path) ? [{ run: `\`cedarloom ext run ${id} ${name}\``, rest: given.slice(1) }] : [];
    });
  });
  const exact = found.filter(({ rest }) => rest.every((a) => words.includes(a)));
  const calls = (exact.length ? exact : found).slice(0, NAMED).map(({ run }) => run);
  return calls.length ? { reason: `Run it with ${calls.join(' or ')}. ${OWNER_GRANTS}` } : {};
}

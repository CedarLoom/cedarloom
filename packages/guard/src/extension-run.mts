// Whether a command runs a file of an extension, installed or built in, by its path, past the approval or switch and the grant that cedarloom ext run checks first
// (docs/plugins/guard.md#extensions). The file counts by where its path leads, as an owner's file does (owner-files.mts identity).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { program, RUNNERS, shown } from '@cedarloom/config/guard-names';
import type { RuleText } from '@cedarloom/config/guard-rules';
import { BUILT_IN_EXTENSIONS, builtInFolder } from '@cedarloom/contracts/built-in';
import { ID, NAME } from '@cedarloom/contracts/names';

import { stateFolder } from '@cedarloom/shared/state';
import { OWNER_GRANTS, TEXTS } from './cedarloom.mts';
import { SHELLS } from './commands.mts';
import { above, expand, from, home, identity, isFolder, type Keys, readings, whole } from './owner-files.mts';
import { ASSIGNMENT, RUN_FILL, unwrap } from './unwrap.mts';
import { isObject } from '@cedarloom/shared/is-object';

// Programs that run a file they are given, beside the shells and the runners.
const INTERPRETERS = /^(?:\.|source|python[\d.]*|perl|ruby|php|osascript|uv)$/;
// A last word that shows where a command's own words end.
const END = '\0end';
// The words of a simple command that may name what it runs: its program and each wrapper before it, by a path (a bare name is looked up in PATH),
// and every word or option value an interpreter gets, but a shell's from -c on, whose text stands in raw as commands of its own.
function runs(words: string[]): string[] {
  const read = unwrap([...words, END]);
  const byPath = (w: string) => w.includes('/') && !ASSIGNMENT.test(w);
  // A wrapper is one where nothing but wrappers and their options stands before it.
  const wrappers = words.filter((w, k) => byPath(w) && !unwrap([w]).length && !unwrap(words.slice(0, k)).length);
  // The line a wrapper gives to a shell stands in raw too.
  if (typeof read === 'string') return wrappers;
  // xargs adds its input's words behind the last one.
  const [name = '', ...rest] = read.at(-1) === RUN_FILL ? read.slice(0, -1) : read;
  const args = rest.slice(0, -1), runner = program(name);
  const line = SHELLS.has(runner) ? args.findIndex((w) => /^-[A-Za-z]*$/.test(w) && w.includes('c')) : -1;
  const given = SHELLS.has(runner) || RUNNERS.has(runner) || INTERPRETERS.test(runner) ? args.slice(0, line < 0 ? args.length : line) : [];
  return [...wrappers, ...[name].filter(byPath), ...given.flatMap((w) => [w, w.slice(w.indexOf('=') + 1)]).filter((w) => w && !w.startsWith('-'))];
}
// The path a word leads to from a folder: itself where it is there, else the folder it names a file of, up to what the shell or xargs fills in;
// null for any other word, such as the code of node -e.
function reached(folder: string, word: string): string | null {
  const path = from(folder, word);
  if (existsSync(path)) return path;
  const [typed = ''] = word.split(/[*?[{$`]/);
  const parent = dirname(from(folder, `${typed}.`));
  return typed.includes('/') && isFolder(parent) ? parent : null;
}

// A path in the folder of a built-in extension in any installed plugin, such as another host's or an older version's.
const SHIPPED = new RegExp(`/node_modules/@cedarloom/extension-(?:${BUILT_IN_EXTENSIONS.join('|')})(?:/|$)`);
// The folder of each extension that ships with CedarLoom; one this install lacks has no file to run.
const builtIns = () => BUILT_IN_EXTENSIONS.flatMap((id) => { try { return [{ id, folder: builtInFolder(id) }]; } catch { return []; } });

/** The simple command that runs a file of an extension, with what its refusal says, or null. raw: the simple commands as written; calls: as the judges read them (calls.mts readCalls), whose cd calls lead to the folders. */
export function ranExtension(command: string, raw: string[][], calls: string[][], cwd: string, env: NodeJS.ProcessEnv, keys: Keys): { words: string[]; said: Pick<RuleText, 'description' | 'reason'> } | null {
  const store = join(stateFolder(env), 'extensions');
  const folders = [...(isFolder(store) ? [store] : []), ...builtIns().map(({ folder }) => folder)];
  const inside = identity([], folders, keys);
  // Each word once, with a command that has it: every shell reading gives the commands again.
  const named = new Map(raw.flatMap((words) => runs(words).map((word): [string, string[]] => [word, words])));
  const commands = [...named.values()];
  for (const { targets, folders: at, lost } of readings(command, calls, [...named.keys()], resolve(home(env), expand(cwd, env)), env, () => above(folders))) {
    for (const [i, word] of targets.entries()) for (const folder of at) {
      // In a folder the guard cannot tell, a bare word names no file by itself (owner-files.mts).
      if (lost && !/[./]/.test(word)) continue;
      const path = reached(folder, expand(shown(word), env));
      if (path === null || !(inside.is(whole(path)) || SHIPPED.test(whole(path)))) continue;
      const words = commands[i]!;
      return { words, said: { ...TEXTS['cedarloom-ext-run'], ...callsOf(store, whole(path), words, keys) } };
    }
  }
  return null;
}

// The most ext run calls a refusal names.
const NAMED = 5;
// The reason with the ext run call of each command and action whose argv holds the file, by the extensions' manifests, those whose other words the call
// has too where there are any; {} where none is found.
function callsOf(store: string, path: string, words: string[], keys: Keys): { reason?: string } {
  const read = (file: string): unknown => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; } };
  const records = read(join(store, 'extensions.json'));
  const installed = Object.entries(isObject(records) ? records : {}).filter(([id]) => ID.test(id)).map(([id, record]) => ({ id, folder: join(store, id), manifest: isObject(record) ? record['manifest'] : undefined }));
  const shipped = builtIns().map(({ id, folder }) => ({ id, folder, manifest: read(join(folder, 'cedarloom-extension.json')) }));
  const found = [...installed, ...shipped].flatMap(({ id, folder, manifest }) => {
    const entries = isObject(manifest) ? [manifest['commands'], manifest['actions']].flat().filter(isObject) : [];
    return entries.flatMap(({ name, argv }) => {
      const given = Array.isArray(argv) ? argv.filter((a) => typeof a === 'string') : [];
      return typeof name === 'string' && NAME.test(name) && identity(given.map((a) => join(folder, a)), [], keys).is(path) ? [{ run: `\`cedarloom ext run ${id} ${name}\``, rest: given.slice(1) }] : [];
    });
  });
  const exact = found.filter(({ rest }) => rest.every((a) => words.includes(a)));
  const calls = (exact.length ? exact : found).slice(0, NAMED).map(({ run }) => run);
  return calls.length ? { reason: `Run it with ${calls.join(' or ')}. ${OWNER_GRANTS}` } : {};
}

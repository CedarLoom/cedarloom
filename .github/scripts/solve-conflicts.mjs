// Solves a merge of main that conflicts only in message catalogs, generated files and pictures, without an agent: the command for
// followUp.conflictFix (docs/watcher/follow-ups.md#before-the-agent). It writes the files and stages nothing. It exits 1 where another
// file conflicts, two texts of one message id differ, or a generator fails or changes a file without a conflict.
// Usage: node .github/scripts/solve-conflicts.mjs   (in the root of the worktree, mid-merge)
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { isMain } from './main.mjs';

const MAIN_SIDE = /^(?:app\/docs\/screenshots\/[^/]+\.png|cli\/contract\/contract\.json)$/;
const messages = (name) => ['pnpm', '--filter', `@cedarloom/${name}`, 'run', 'messages'];
// In the order they run: the app's server loads the config's validators and the messages, and its routes make the API document.
/** @type {[RegExp, string[]][]} */
const GENERATORS = [
  [/^packages\/config\/src\/validators\.mts$/, [process.execPath, '.github/scripts/skills-doc.mjs']],
  [/^app\/packages\/core\/src\/messages\/(?:(?:en|de)\.(?:po|json)|catalog\.ts)$/, messages('core')],
  [/^app\/packages\/app\/src\/messages\/(?:(?:en|de)\.(?:po|json)|catalog\.ts)$/, messages('app')],
  [/^app\/packages\/ui\/src\/messages\/(?:(?:en|de)\.(?:po|json)|catalog\.ts)$/, messages('ui')],
  [/^app\/packages\/(?:app\/openapi\.json|ui\/src\/openapi\.d\.ts)$/, ['pnpm', '--dir', 'app', 'run', 'api']],
];

// The entries of a .po file by message id, each with its comments; the header's id is empty.
/** @param {string} text @param {string} file @returns {Map<string, string>} */
function entriesOf(text, file) {
  const entries = new Map();
  for (const entry of text.trim().split(/\n{2,}/)) {
    const ids = [...entry.matchAll(/^msgid "(.*)"$/gm)].map(([, id]) => id);
    if (ids.length !== 1 || entries.has(ids[0])) throw new Error(`${file}: not one entry per message id at ${ids.join(', ') || entry}`);
    entries.set(ids[0], entry);
  }
  return entries;
}

/**
 * Merges the two sides of a .po file by message id, in main's order, each message only the branch has after the one before it there.
 * A message both sides changed differently, or one changed and the other removed, throws.
 * @param {{ base: string, branch: string, main: string }} sides @param {string} file
 */
export function mergePo(sides, file) {
  const base = entriesOf(sides.base, file), branch = entriesOf(sides.branch, file), merged = entriesOf(sides.main, file);
  const order = [...merged.keys()];
  let before = '';
  for (const id of new Set([...branch.keys(), ...base.keys()])) {
    const was = base.get(id), ours = branch.get(id), theirs = merged.get(id);
    if (ours !== was && ours !== theirs) {
      if (theirs !== was) throw new Error(`${file}: the branch and main have different texts for ${id}`);
      if (theirs === undefined) order.splice(order.indexOf(before) + 1, 0, id);
      if (ours === undefined) merged.delete(id);
      else merged.set(id, ours);
    }
    if (merged.has(id)) before = id;
  }
  return `${order.flatMap((id) => merged.get(id) ?? []).join('\n\n')}\n`;
}

const git = (...args) => execFileSync('git', args, { maxBuffer: 1 << 28 });
const paths = (...args) => git(...args).toString().split('\0').filter(Boolean);

// The blobs of each conflicting file by stage: 1 the base, 2 the branch, 3 main. Read from a test merge, as the watcher has staged main's
// side of each file before it runs this.
/** @returns {Map<string, Record<string, string>>} */
function conflicts() {
  const { status, stdout, stderr } = spawnSync('git', ['merge-tree', '--write-tree', '--no-messages', '-z', 'HEAD', 'MERGE_HEAD'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  // Exit 1 is a conflict, which prints the merged tree first, or a missing MERGE_HEAD, which prints nothing.
  if ((status !== 0 && status !== 1) || !stdout) throw new Error(`no merge to read: ${stderr.trim()}`);
  const files = new Map();
  for (const line of stdout.split('\0').slice(1).filter(Boolean)) {
    const [, blob, stage, file] = /^\d+ ([0-9a-f]+) ([123])\t(.+)$/s.exec(line) ?? [];
    files.set(file, { ...files.get(file), [stage]: blob });
  }
  return files;
}

function run([program, ...args]) {
  const { status, error } = spawnSync(program, args, { stdio: ['ignore', 'inherit', 'inherit'] });
  if (status !== 0) throw new Error(`${[program, ...args].join(' ')} failed${error ? `: ${error.message}` : ''}`);
}

function solve() {
  const files = conflicts();
  const names = [...files.keys()];
  // A file without all three stages was added on both sides, removed or renamed.
  const other = [...files].filter(([file, stages]) => Object.keys(stages).length !== 3 || !(MAIN_SIDE.test(file) || GENERATORS.some(([made]) => made.test(file))));
  if (other.length) throw new Error(`no script solves the conflict in ${other.map(([file]) => file).join(', ')}`);
  // Every message is merged before a file is written.
  const solved = [...files].map(([file, stages]) => {
    const [base, branch, main] = ['1', '2', '3'].map((stage) => git('cat-file', 'blob', stages[stage]));
    return { file, content: file.endsWith('.po') ? mergePo({ base: base.toString(), branch: branch.toString(), main: main.toString() }, file) : main };
  });
  for (const { file, content } of solved) writeFileSync(file, content);
  const generators = GENERATORS.filter(([made]) => names.some((file) => made.test(file)));
  if (generators.length) run(['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts']);
  for (const [, command] of generators) run(command);
  const changed = new Set([...paths('diff', '--name-only', '-z'), ...paths('ls-files', '--others', '--exclude-standard', '-z')]);
  for (const file of names) changed.delete(file);
  if (changed.size) throw new Error(`files without a conflict changed: ${[...changed].join(', ')}`);
  console.log(`solved: ${names.join(', ') || 'no file conflicts'}`);
}

if (isMain(import.meta.url)) {
  try {
    solve();
  } catch (e) {
    console.error(`solve-conflicts: ${e.message}`);
    process.exitCode = 1;
  }
}

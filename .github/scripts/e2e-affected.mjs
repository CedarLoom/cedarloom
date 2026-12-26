// Which e2e specs a change reaches, from app/packages/ui/e2e/spec-map.json and the import graph of app/packages/ui/src.
// Usage: node .github/scripts/e2e-affected.mjs check
//        node .github/scripts/e2e-affected.mjs affected (--all | --base <ref>)  prints `all`, `none` or the spec files, which Playwright takes as arguments
// A spec runs when a changed file lies in the closure of a screen it declares, or when the change is shared code: the shell
// (main.tsx and what it imports at load), a file no declared screen reaches, a fixture, the config, the map, CI, or anything outside
// the UI's own sources and specs. Specs that declare "all" run for every change to the UI's sources.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from './main.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const UI = 'app/packages/ui';
const SRC = `${UI}/src/`;
const E2E = `${UI}/e2e/`;
const MAP = `${E2E}spec-map.json`;
const STATIC = /\bfrom\s*(['"])(\.[^'"]*)\1|^import\s*(['"])(\.[^'"]*)\3/gm;
const DYNAMIC = /\bimport\s*\(\s*(['"])(\.[^'"]*)\1/g;
const isTestFile = (f) => /\.test\.tsx?$/.test(f);
const read = (f) => readFileSync(join(root, f), 'utf8');

const sourcesOf = (dir = SRC) =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sourcesOf(`${dir}${e.name}/`) : [`${dir}${e.name}`]));

/** The relative imports of each non-test source file under src, resolved: file -> {static, dynamic}. */
export function importGraph(files, source) {
  const graph = new Map();
  for (const f of files.filter((x) => !isTestFile(x))) {
    const text = source(f);
    const edges = { static: new Set(), dynamic: new Set() };
    const resolved = (rel) => normalize(join(dirname(f), rel));
    for (const m of text.matchAll(STATIC)) edges.static.add(resolved(m[2] ?? m[4]));
    for (const m of text.matchAll(DYNAMIC)) edges.dynamic.add(resolved(m[2]));
    for (const set of Object.values(edges)) for (const t of set) if (!files.includes(t)) set.delete(t);
    graph.set(f, edges);
  }
  return graph;
}

const closure = (graph, from, { dynamic }) => {
  const seen = new Set();
  const walk = (f) => {
    if (seen.has(f) || !graph.has(f)) return;
    seen.add(f);
    for (const t of graph.get(f).static) walk(t);
    if (dynamic) for (const t of graph.get(f).dynamic) walk(t);
  };
  walk(from);
  return seen;
};

/** The screens (the modules views.tsx imports lazily) and the files of the shell (what main.tsx loads before any screen). */
function screensOf(graph) {
  const views = `${SRC}views.tsx`;
  return {
    screens: [...(graph.get(views)?.dynamic ?? [])].map((f) => f.slice(SRC.length)).sort((a, b) => a.localeCompare(b)),
    shell: closure(graph, `${SRC}main.tsx`, { dynamic: false }),
  };
}

/** `all`, `none` or the spec files (names in the map) that the changed files reach. */
export function affected(changed, map, graph, specFiles) {
  const { shell } = screensOf(graph);
  const names = Object.keys(map.specs);
  const everywhere = names.filter((n) => map.specs[n] === 'all');
  const reached = new Set();
  const closures = Object.fromEntries(names.filter((n) => map.specs[n] !== 'all').map((n) => [n, new Set(map.specs[n].flatMap((s) => [...closure(graph, `${SRC}${s}`, { dynamic: true })]))]));
  for (const f of changed) {
    if (isTestFile(f) || f.endsWith('.md')) continue;
    if (f.startsWith(SRC)) {
      if (!graph.has(f) || shell.has(f)) return 'all';
      const hit = names.filter((n) => closures[n]?.has(f));
      if (!hit.length) return 'all';
      hit.concat(everywhere).forEach((n) => reached.add(n));
    } else if (f.startsWith('app/docs/screenshots/')) reached.add('showcase.spec.ts');
    else if (f.startsWith('app/docs/')) continue;
    else if (f.startsWith(E2E) && /\.spec\.ts(-snapshots\/|$)/.test(f)) {
      const spec = f.slice(E2E.length).replace(/\.spec\.ts.*$/, '.spec.ts');
      if (!specFiles.includes(spec) && !names.includes(spec)) return 'all';
      reached.add(spec);
    } else return 'all';
  }
  return reached.size ? names.filter((n) => reached.has(n)) : 'none';
}

/** The problems of the map: a spec file or a screen without an entry, a spec that visits a screen it does not declare. */
export function mapProblems(map, graph, specFiles, specText) {
  const problems = [];
  const { screens } = screensOf(graph);
  const names = Object.keys(map.specs);
  for (const s of specFiles) if (!names.includes(s)) problems.push(`${s} has no entry in spec-map.json`);
  for (const n of names) if (!specFiles.includes(n)) problems.push(`spec-map.json names ${n}, which is no spec file`);
  const declared = new Set(names.flatMap((n) => (map.specs[n] === 'all' ? [] : map.specs[n])));
  for (const s of screens) if (!declared.has(s) && !map.untested.includes(s)) problems.push(`the screen ${s} is declared by no spec: name one, or list it under untested`);
  for (const s of [...declared, ...map.untested]) if (!screens.includes(s)) problems.push(`spec-map.json names the screen ${s}, which views.tsx does not load`);
  const routes = Object.entries(map.routes).sort((a, b) => b[0].length - a[0].length);
  for (const n of names.filter((x) => map.specs[x] !== 'all' && specFiles.includes(x))) {
    for (const m of specText(n).matchAll(/['"`](\/(?:[a-z][\w-]*(?:\/[\w$.-]+)*)?)(?=[?#'"`/])/g)) {
      const hit = routes.find(([r]) => m[1] === r || m[1].startsWith(`${r}/`));
      if (hit && !map.specs[n].includes(hit[1])) problems.push(`${n} visits ${m[1]}, which shows ${hit[1]}: add it to its screens`);
    }
    if (/['"`]\/['"`?#]|goto\((?:target\.)?url\)/.test(specText(n)) && !map.specs[n].includes('home.tsx')) problems.push(`${n} visits the home view: add home.tsx to its screens`);
  }
  return problems;
}

function load() {
  const files = sourcesOf();
  const graph = importGraph(files, read);
  const map = JSON.parse(read(MAP));
  const specFiles = readdirSync(join(root, E2E)).filter((f) => f.endsWith('.spec.ts')).sort();
  return { graph, map, specFiles };
}

if (isMain(import.meta.url)) {
  const { values, positionals: [command, ...more] } = parseArgs({ allowPositionals: true, options: { all: { type: 'boolean' }, base: { type: 'string' } } });
  const base = values.base;
  const { graph, map, specFiles } = load();
  if (command === 'check') {
    const problems = mapProblems(map, graph, specFiles, (n) => read(`${E2E}${n}`));
    problems.forEach((p) => console.error(`e2e map: ${p}`));
    process.exitCode = problems.length ? 1 : 0;
  } else if (command === 'affected' && values.all && !more.length && base === undefined) console.log('all');
  else if (command === 'affected' && base && !base.startsWith('-') && !values.all && !more.length) {
    const diff = spawnSync('git', ['diff', '-z', '--name-only', '--no-renames', base, 'HEAD'], { cwd: root, encoding: 'utf8' });
    if (diff.status !== 0) throw new Error(`git diff failed: ${diff.stderr}`);
    const result = affected(diff.stdout.split('\0').filter(Boolean), map, graph, specFiles);
    console.log(Array.isArray(result) ? result.map((n) => `e2e/${n}`).join(' ') : result);
  } else {
    console.error('Usage: e2e-affected.mjs check | affected (--all | --base <ref>)');
    process.exitCode = 2;
  }
}

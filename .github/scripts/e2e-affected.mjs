// Which e2e specs a change reaches, from app/packages/ui/e2e/spec-map.json and the import graph of app/packages/ui/src.
// Usage: node .github/scripts/e2e-affected.mjs check
//        node .github/scripts/e2e-affected.mjs affected (--all | --base <ref>)  prints `all`, `none` or the spec files, which Playwright takes as arguments
//        node .github/scripts/e2e-affected.mjs shard <i>/<n> <chromium|firefox> "<what affected printed>"  prints the spec files of the i-th of n
//                                                   jobs, split by the time they take, or `none`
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
    } else if (f.startsWith('app/docs/')) continue;
    else if (f.startsWith(E2E) && f.endsWith('.spec.ts')) {
      const spec = f.slice(E2E.length);
      if (!specFiles.includes(spec) && !names.includes(spec)) return 'all';
      reached.add(spec);
    } else return 'all';
  }
  return reached.size ? names.filter((n) => reached.has(n)) : 'none';
}

// The minutes of each spec file's tests in Chromium, the mean of ten runs of CI (app/docs/agents/ui-tests.md#the-two-jobs says how to
// renew them); one without a time counts as an average one. A stale number costs only an even split.
const MINUTES = {
  'accounts.spec.ts': 0.4,
  'bench.spec.ts': 1.31,
  'cost.spec.ts': 0.28,
  'extensions.spec.ts': 0.66,
  'filter.spec.ts': 0.09,
  'flows.spec.ts': 1.35,
  'guards.spec.ts': 0.78,
  'health.spec.ts': 0.44,
  'history.spec.ts': 0.21,
  'home.spec.ts': 0.32,
  'inbox.spec.ts': 1.14,
  'kaizen.spec.ts': 0.86,
  'metrics.spec.ts': 0.13,
  'palette.spec.ts': 0.13,
  'plugins.spec.ts': 0.36,
  'projects.spec.ts': 1.16,
  'pulls.spec.ts': 0.38,
  'queue.spec.ts': 0.28,
  'settings.spec.ts': 4.98,
  'shell.spec.ts': 1.73,
  'showcase.spec.ts': 1.07,
  'tasks-measured.spec.ts': 0.7,
  'tasks.spec.ts': 2.71,
  'tickets.spec.ts': 0.21,
  'triggers.spec.ts': 0.23,
  'update.spec.ts': 0.2,
};
const AVERAGE = Object.values(MINUTES).reduce((a, b) => a + b) / Object.keys(MINUTES).length;
// What the project `firefox` of playwright.config.ts ignores. It takes no time there, but stays in the split: Playwright alone decides what runs.
const NOT_IN_FIREFOX = ['showcase.spec.ts', 'tasks-measured.spec.ts'];
/** The minutes a spec file counts in the split of a browser's tests. */
export const specMinutes = (spec, browser) => (browser === 'firefox' && NOT_IN_FIREFOX.includes(spec) ? 0 : (MINUTES[spec] ?? AVERAGE));

/** The files of the i-th of n shards: the slowest first, each to the shard with the least time so far. The order of files does not matter. */
export function shardOf(files, minutes, i, n) {
  const shards = Array.from({ length: n }, () => ({ time: 0, files: [] }));
  for (const f of files.toSorted((a, b) => minutes(b) - minutes(a) || (a < b ? -1 : 1))) {
    const shard = shards.reduce((least, s) => (s.time < least.time ? s : least));
    shard.files.push(f);
    shard.time += minutes(f);
  }
  return shards[i - 1]?.files ?? [];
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
  } else if (command === 'shard' && more.length === 3 && /^[1-9]\d*\/[1-9]\d*$/.test(more[0]) && ['chromium', 'firefox'].includes(more[1]) && more[2] && !values.all && base === undefined) {
    const [shard, browser, reached] = more;
    const specs = reached === 'all' ? specFiles.map((n) => `e2e/${n}`) : reached.split(' ');
    const minutes = (f) => specMinutes(f.slice('e2e/'.length), browser);
    console.log(shardOf(specs, minutes, ...shard.split('/').map(Number)).join(' ') || 'none');
  } else {
    console.error('Usage: e2e-affected.mjs check | affected (--all | --base <ref>) | shard <i>/<n> <chromium|firefox> "<specs>"');
    process.exitCode = 2;
  }
}

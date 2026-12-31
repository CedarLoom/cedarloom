import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { affected, importGraph, mapProblems, shardOf, specMinutes } from './e2e-affected.mjs';

const S = 'app/packages/ui/src/';
const sources = {
  'main.tsx': "import { routerFor } from './views.tsx';\nimport './brand.css';",
  'views.tsx': "import { Bar } from './bar.tsx';\nconst a = () => import('./home.tsx');\nconst b = () => import('./flows.tsx');",
  'bar.tsx': '',
  'brand.css': '',
  'home.tsx': "import { Card } from './card.tsx';",
  'flows.tsx': "import { Card } from './card.tsx';\nimport { Canvas } from './canvas.tsx';",
  'card.tsx': '',
  'canvas.tsx': '',
  'orphan.tsx': '',
};
const files = Object.keys(sources).map((f) => S + f);
const graph = importGraph(files, (f) => sources[f.slice(S.length)]);
const map = { specs: { 'home.spec.ts': ['home.tsx'], 'flows.spec.ts': ['flows.tsx'], 'shell.spec.ts': 'all' }, untested: [], routes: { '/flows': 'flows.tsx' } };
const specs = ['home.spec.ts', 'flows.spec.ts', 'shell.spec.ts'];
const hit = (...changed) => affected(changed, map, graph, specs);

test('e2e affected: a screen file runs its specs and the specs of every screen, a shared file runs all', () => {
  assert.deepEqual(hit(`${S}canvas.tsx`), ['flows.spec.ts', 'shell.spec.ts']);
  assert.deepEqual(hit(`${S}card.tsx`), ['home.spec.ts', 'flows.spec.ts', 'shell.spec.ts']);
  assert.equal(hit(`${S}bar.tsx`), 'all');
  assert.equal(hit(`${S}orphan.tsx`), 'all');
  assert.equal(hit('.github/workflows/ci.yml'), 'all');
  assert.equal(hit('app/packages/ui/e2e/fixtures.ts'), 'all');
});

test('e2e affected: a spec runs that spec, tests and prose none', () => {
  assert.deepEqual(hit('app/packages/ui/e2e/home.spec.ts'), ['home.spec.ts']);
  assert.deepEqual(hit('app/packages/ui/e2e/new.spec.ts'), 'all');
  assert.equal(hit(`${S}canvas.test.ts`, 'app/docs/agents/ui-tests.md'), 'none');
});

test('e2e map: a spec without an entry, a screen no spec declares and a visit to an undeclared screen fail', () => {
  const problems = mapProblems(map, graph, [...specs, 'extra.spec.ts'], (n) => (n === 'home.spec.ts' ? "goto('/flows')" : ''));
  assert.deepEqual(problems, ['extra.spec.ts has no entry in spec-map.json', 'home.spec.ts visits /flows, which shows flows.tsx: add it to its screens']);
});

// A spec in neither job would leave its tests out of every CI run, with both jobs green.
test('e2e shards: each spec runs in exactly one of the two jobs, and their times differ by less than a tenth', () => {
  const all = readdirSync(new URL('../../app/packages/ui/e2e', import.meta.url)).filter((f) => f.endsWith('.spec.ts'));
  const sorted = (files) => files.toSorted((a, b) => a.localeCompare(b));
  for (const browser of ['chromium', 'firefox']) {
    const minutes = (f) => specMinutes(f, browser);
    // The second job lists the files in another order.
    const split = (files) => [shardOf(files, minutes, 1, 2), shardOf(files.toReversed(), minutes, 2, 2)];
    for (const files of [all, all.slice(0, 5), ['home.spec.ts'], ['home.spec.ts', 'new.spec.ts']]) assert.deepEqual(sorted(split(files).flat()), sorted(files), browser);
    const [a, b] = split(all).map((files) => files.reduce((sum, f) => sum + minutes(f), 0));
    assert.ok(Math.abs(a - b) < Math.max(a, b) / 10, `${browser}: ${a} and ${b} minutes`);
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { affected, importGraph, mapProblems } from './e2e-affected.mjs';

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

test('e2e affected: a spec and its baselines run that spec, tests and prose none', () => {
  assert.deepEqual(hit('app/packages/ui/e2e/flows.spec.ts-snapshots/a-chromium-linux.png'), ['flows.spec.ts']);
  assert.deepEqual(hit('app/packages/ui/e2e/new.spec.ts'), 'all');
  assert.equal(hit(`${S}canvas.test.ts`, 'app/docs/agents/ui-tests.md'), 'none');
});

test('e2e map: a spec without an entry, a screen no spec declares and a visit to an undeclared screen fail', () => {
  const problems = mapProblems(map, graph, [...specs, 'extra.spec.ts'], (n) => (n === 'home.spec.ts' ? "goto('/flows')" : ''));
  assert.deepEqual(problems, ['extra.spec.ts has no entry in spec-map.json', 'home.spec.ts visits /flows, which shows flows.tsx: add it to its screens']);
});

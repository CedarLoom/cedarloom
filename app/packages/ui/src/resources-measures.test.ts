import { expect, it } from 'vitest';
import { byComponent, memoryBar } from './resources-measures.ts';

const use = (rssBytes: number) => ({ rssBytes, cpuPercent: 0, processes: 1 });
// 100 bytes of RAM, 60 used: CedarLoom 40, of it the sandbox 30, the workers 9.5 and the watcher 0.5.
const resources = {
  at: '2026-12-15T19:42:00.300Z',
  machine: { totalBytes: 100, usedBytes: 60, compressedBytes: null, pressure: null, load: 1, cores: 4 },
  total: use(40),
  components: [
    { id: 'watcher' as const, ...use(0.5), children: [] },
    { id: 'workers' as const, ...use(9.5), children: [] },
    { id: 'app' as const, ...use(0) },
    { id: 'sandbox' as const, ...use(30), vmBytes: null, shared: null },
  ],
};

it('the memory bar gives each part its share, a tiny part 1 percent from the widest, and adds up to 100', () => {
  expect(memoryBar(resources)).toEqual([
    { part: 'sandbox', bytes: 30, width: 30 },
    { part: 'workers', bytes: 9.5, width: 9.5 },
    { part: 'cedarloom', bytes: 0.5, width: 1 },
    { part: 'others', bytes: 20, width: 20 },
    { part: 'free', bytes: 40, width: 39.5 },
  ]);
});

it('the components list in the table order with their share of CedarLoom, a missing one left out', () => {
  expect(byComponent(resources).map(({ component: { id }, share }) => [id, share])).toEqual([
    ['sandbox', 0.75],
    ['workers', 0.2375],
    ['app', 0],
    ['watcher', 0.0125],
  ]);
});

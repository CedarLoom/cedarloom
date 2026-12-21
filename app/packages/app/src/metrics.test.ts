import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { afterAll, describe, expect, it } from 'vitest';
import { metricsFile } from './metrics.ts';

const Row = z.object({ kind: z.string(), ms: z.number() });
const base = mkdtempSync(join(tmpdir(), 'cedarloom-metrics-'));
afterAll(() => rmSync(base, { recursive: true, force: true }));
const lines = (file: string): string[] => readFileSync(file, 'utf8').split('\n').filter(Boolean);

describe('metrics file', () => {
  it('appends one line per measure with its time, in a folder it creates', () => {
    const file = join(base, 'new', 'app-metrics.jsonl');
    const metrics = metricsFile(
      file,
      () => new Date(0),
      () => undefined,
    );
    metrics.record({ kind: 'startup', ms: 120 });
    metrics.record({ kind: 'error', message: 'boom' });
    expect(lines(file)).toEqual([
      '{"at":"1970-01-01T00:00:00.000Z","kind":"startup","ms":120}',
      '{"at":"1970-01-01T00:00:00.000Z","kind":"error","message":"boom"}',
    ]);
  });

  it('cuts back to the newest lines of each kind, which leaves the rare ones in a stream of routes', () => {
    const file = join(base, 'bounded.jsonl');
    const metrics = metricsFile(
      file,
      () => new Date(0),
      () => undefined,
    );
    metrics.record({ kind: 'startup', ms: 7 });
    for (let i = 0; i < 2999; i += 1) metrics.record({ kind: 'route', route: '/api/x', status: 200, ms: i });
    const kept = lines(file).map((line) => Row.parse(JSON.parse(line)));
    expect([
      kept.length,
      kept.filter((m) => m.kind === 'startup').length,
      kept.filter((m) => m.kind === 'route').length,
    ]).toEqual([2001, 1, 2000]);
    expect([kept[1]?.ms, kept.at(-1)?.ms]).toEqual([999, 2998]);
  });
});

describe('metrics file on open and on failure', () => {
  it('cuts back a file an earlier run left, as it opens', () => {
    const file = join(base, 'left.jsonl');
    writeFileSync(file, `${Array.from({ length: 2500 }, (_, i) => `{"kind":"route","ms":${i}}`).join('\n')}\n`);
    metricsFile(
      file,
      () => new Date(0),
      () => undefined,
    );
    const kept = lines(file).map((line) => Row.parse(JSON.parse(line)));
    expect([kept.length, kept[0]?.ms]).toEqual([2000, 500]);
  });

  it('hands a failed write to its caller instead of throwing', () => {
    const file = join(base, 'gone.jsonl');
    const failed: unknown[] = [];
    const metrics = metricsFile(
      file,
      () => new Date(0),
      (error) => void failed.push(error),
    );
    rmSync(base, { recursive: true, force: true });
    metrics.record({ kind: 'startup', ms: 1 });
    expect(failed).toHaveLength(1);
  });
});

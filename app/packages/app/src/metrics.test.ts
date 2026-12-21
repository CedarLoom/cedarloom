import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { metricsFile } from './metrics.ts';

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

  it('keeps its newest 2000 lines once it holds 4000, counting the lines an earlier run left', () => {
    const file = join(base, 'bounded.jsonl');
    writeFileSync(file, `${Array.from({ length: 3999 }, (_, i) => `{"n":${i}}`).join('\n')}\n`);
    const metrics = metricsFile(
      file,
      () => new Date(0),
      () => undefined,
    );
    metrics.record({ kind: 'startup', ms: 1 });
    expect(lines(file)).toHaveLength(4000);
    metrics.record({ kind: 'startup', ms: 2 });
    const kept = lines(file);
    expect([kept.length, kept[0], kept.at(-1)]).toEqual([
      2000,
      '{"n":2001}',
      '{"at":"1970-01-01T00:00:00.000Z","kind":"startup","ms":2}',
    ]);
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

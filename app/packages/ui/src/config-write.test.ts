import { QueryClient } from '@tanstack/react-query';
import createClient from 'openapi-fetch';
import { describe, expect, it } from 'vitest';
import type { RecommendedChange } from './config-rows.ts';
import { writeBatch } from './config-write.ts';
import type { paths } from './openapi.d.ts';

const change = (key: string, value: number): RecommendedChange => ({
  key,
  target: { kind: 'setting', path: [key], scope: 'user' },
  actual: undefined,
  suggested: value,
  value,
  security: false,
  command: '',
});

describe('a batch of config writes', () => {
  it('stops at a refused second write: the first is written, the third is not sent', async () => {
    const sent: unknown[] = [];
    const written = { values: { user: { daysKept: 7 } } };
    const client = createClient<paths>({
      baseUrl: 'http://app.test',
      fetch: async (request) => {
        sent.push(await request.json());
        return sent.length === 1
          ? Response.json(written)
          : Response.json({ code: 'config.refused', params: { key: 'maxWorkers', reason: 'no' } }, { status: 409 });
      },
    });
    const queries = new QueryClient();
    const outcome = await writeBatch(client, queries, undefined, [
      change('daysKept', 7),
      change('maxWorkers', 0),
      change('sessionHours', 2),
    ]);
    expect([outcome.applied, outcome.failed?.key]).toEqual([1, 'maxWorkers']);
    expect(sent).toEqual([
      { path: ['daysKept'], scope: 'user', value: 7 },
      { path: ['maxWorkers'], scope: 'user', value: 0 },
    ]);
    expect(queries.getQueryData(['settings', null])).toMatchObject({ answer: { data: written } });
  });
});

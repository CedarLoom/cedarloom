import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { api } from './api.ts';
import { InboxGates } from './inbox-gates.tsx';
import type { components } from './openapi.d.ts';
import { okAnswer, renderView } from './render-view.ts';

type Run = components['schemas']['RunList']['runs'][number];

const HEAD = '0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d';
const OLDER = '9f8e7d6c5b4a39281706f5e4d3c2b1a098765432';

const gateRun = (gates: Run['gates']): Run => ({
  runId: 'flow-acme-app-12',
  repo: 'acme/app',
  tracker: null,
  issue: 12,
  pr: 14,
  risk: 'critical',
  step: null,
  gates,
});
const gate = (headSha: string, status: 'open' | 'resolved', openedAt: string) => ({
  [`owner-${headSha}`]: { kind: 'owner', status, headSha, openedAt },
});
type Finding = components['schemas']['RunList']['findings'][number];
const shown = (
  runs: Run[],
  findings: Finding[] = [],
  keep: (repo: string | null) => boolean = () => true,
): Promise<string> =>
  renderView('/', () => createElement(InboxGates, { client: api(), answered: okAnswer({ runs, findings }), keep }), []);

describe('the owner gates of the Inbox', () => {
  it('inbox gates: the newest gate of a pull request shows with its head and buttons while open, and leaves once resolved', async () => {
    const open = await shown([gateRun(gate(HEAD, 'open', '2026-12-17T08:19:00.000Z'))]);
    expect(open).toContain('acme/app#14');
    expect(open).toContain('0c1d2e3');
    expect(open.match(/<button/g)).toHaveLength(2);
    const resolved = await shown([gateRun(gate(HEAD, 'resolved', '2026-12-17T08:19:00.000Z'))]);
    expect(resolved).not.toContain('acme/app#14');
    const older = await shown([
      gateRun({
        ...gate(HEAD, 'resolved', '2026-12-17T08:19:00.000Z'),
        ...gate(OLDER, 'open', '2026-12-17T07:00:00.000Z'),
      }),
    ]);
    expect(older).not.toContain('acme/app#14');
    const rebuilt = await shown([
      gateRun(gate(HEAD, 'open', '2026-12-17T08:19:00.000Z')),
      gateRun(gate(OLDER, 'open', '2026-12-17T07:00:00.000Z')),
    ]);
    expect(rebuilt).toContain('0c1d2e3');
    expect(rebuilt).not.toContain('9f8e7d6');
    const ended = await shown([{ ...gateRun(gate(HEAD, 'open', '2026-12-17T08:19:00.000Z')), status: 'failed' }]);
    expect(ended).not.toContain('acme/app#14');
    const stepped = await shown([
      gateRun({
        ...gate(HEAD, 'open', '2026-12-17T07:00:00.000Z'),
        'merge.1': { kind: 'owner', status: 'resolved', headSha: HEAD, openedAt: '2026-12-17T08:19:00.000Z' },
      }),
    ]);
    expect(stepped).toContain('0c1d2e3');
  });

  it('a gate cedarloom would refuse an answer at says why, and neither Approve nor Reject can be pressed', async () => {
    const run = gateRun(gate(HEAD, 'open', '2026-12-17T08:19:00.000Z'));
    const disabled = /<button[^>]* disabled=""/g;
    expect((await shown([run])).match(disabled)).toBeNull();
    const refused = await shown([{ ...run, gateRefusal: 'worker acme-1 ran without a sandbox' }]);
    expect(refused).toContain('worker acme-1 ran without a sandbox');
    expect(refused.match(disabled)).toHaveLength(2);
  });
});

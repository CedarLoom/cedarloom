import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { api } from './api.ts';
import { decisions, GateQuestion, GateTable, InboxGates, useInboxJournal } from './inbox-gates.tsx';
import type { components } from './openapi.d.ts';
import { okAnswer, renderView } from './render-view.ts';

type Run = components['schemas']['RunList']['runs'][number];

const HEAD = '0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d';
const OLDER = '9f8e7d6c5b4a39281706f5e4d3c2b1a098765432';

const gateRun = (gates: Run['gates']): Run => ({
  runId: 'build-acme-app-12.gate',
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

const journalOf = async (runs: Run[], findings: Finding[] = [], shows = true) => {
  let seen: ReturnType<typeof useInboxJournal> | undefined;
  const Probe = () => {
    seen = useInboxJournal(api(), shows);
    return null;
  };
  await renderView('/', () => createElement(Probe), [[['journal'], okAnswer({ runs, findings })]]);
  if (seen === undefined) throw new Error('probe did not render');
  return seen;
};

const OPEN = { repo: 'acme/app', pr: 14, risk: 'critical', head: HEAD, openedAt: '2026-12-17T08:19:00.000Z' } as const;
const KEY = `acme/app#14 ${HEAD}`;
const decided = {
  response: new Response(null, { status: 200 }),
  data: { task: 'acme/app#14', pr: 14, head: HEAD, decision: 'approved' as const },
};

// The decisions on gates with `answer` as the server's answer to each POST, which `posted` records, and their steps.
const deciding = (answer: () => Promise<Awaited<ReturnType<Parameters<typeof decisions>[0]>>>) => {
  let kept: Parameters<typeof GateTable>[0]['steps'] = {};
  const posted: unknown[] = [];
  const acts = decisions(
    async (body) => {
      posted.push(body);
      return answer();
    },
    async () => undefined,
    (change) => {
      kept = change(kept);
    },
  );
  return { acts, posted, steps: () => kept };
};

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
});

describe('the journal findings and scope of the Inbox', () => {
  it('inbox gates findings: keeps the section visible and renders unreadable-run findings with or without open gates', async () => {
    const unreadable: Finding[] = [{ code: 'journal.unreadable', severity: 'warning', params: { count: 1 } }];
    const empty = await journalOf([], unreadable);
    expect(empty.gated(() => true)).toBe(true);
    expect(empty.gated(() => false)).toBe(true);
    const alone = await shown([], unreadable);
    expect(alone).toContain('cannot be read, so this view leaves it out.');
    expect(alone).not.toContain('None.');
    const withGate = await shown([gateRun(gate(HEAD, 'open', '2026-12-17T08:19:00.000Z'))], unreadable);
    expect(withGate).toContain('acme/app#14');
    expect(withGate).toContain('cannot be read, so this view leaves it out.');
  });

  it('inbox gates scope: offers every open gate repository, hides out-of-scope gates, and drops gated when none match', async () => {
    const runs = [
      gateRun(gate(HEAD, 'open', '2026-12-17T08:19:00.000Z')),
      { ...gateRun(gate(OLDER, 'open', '2026-12-17T09:00:00.000Z')), runId: 'other', repo: 'acme/other', pr: 20 },
    ];
    const journal = await journalOf(runs);
    expect(journal.repos).toEqual(['acme/app', 'acme/other']);
    expect(journal.gated((repo) => repo === 'acme/app')).toBe(true);
    expect(journal.gated((repo) => repo === 'acme/none')).toBe(false);
    const hidden = await journalOf(runs, [], false);
    expect(hidden.repos).toEqual([]);
    expect(hidden.gated(() => true)).toBe(false);
    const scoped = await shown(runs, [], (repo) => repo === 'acme/app');
    expect(scoped).toContain('acme/app#14');
    expect(scoped).not.toContain('acme/other#20');
  });
});

describe('the decisions on owner gates', () => {
  it('gate critical confirm: a critical gate, or one of no known risk, asks first, and sends the head it named only once confirmed', async () => {
    const { acts, posted, steps } = deciding(async () => decided);
    acts.press(OPEN, 'approve');
    acts.press({ ...OPEN, pr: 15, risk: null }, 'reject');
    expect(posted).toEqual([]);
    expect(steps()).toEqual({ [KEY]: { asking: 'approve' }, [`acme/app#15 ${HEAD}`]: { asking: 'reject' } });
    const asked = await renderView('/', () => createElement(GateQuestion, { gate: OPEN, decision: 'approve' }), []);
    expect(asked).toContain('acme/app#14');
    expect(asked).toContain(HEAD);
    await acts.send(OPEN, 'approve');
    acts.press({ ...OPEN, pr: 16, risk: 'elevated' }, 'reject');
    expect(posted).toEqual([
      { repo: 'acme/app', pr: 14, head: HEAD, decision: 'approve' },
      { repo: 'acme/app', pr: 16, head: HEAD, decision: 'reject' },
    ]);
  });

  it('gate refused reason: a refused decision shows why in its row', async () => {
    const reason = `acme/app#14: its gate is on ${HEAD}, an older head than 1a2b3c4`;
    const refusal = {
      code: 'command.failed' as const,
      params: { command: `cedarloom gate approve acme/app#14 --head ${HEAD} --json`, exitCode: 2, message: reason },
    };
    const { acts, steps } = deciding(async () => ({ response: new Response(null, { status: 502 }), error: refusal }));
    await acts.send(OPEN, 'approve');
    const html = await renderView(
      '/',
      () => createElement(GateTable, { gates: [OPEN], steps: steps(), press: () => undefined }),
      [],
    );
    expect(html).toContain(reason);
  });
});

describe('the Inbox link count', () => {
  it('counts an open owner gate, and no resolved one', async () => {
    expect((await journalOf([gateRun(gate(HEAD, 'open', '2026-12-17T08:19:00Z'))])).open).toBe(1);
    expect((await journalOf([gateRun(gate(HEAD, 'resolved', '2026-12-17T08:19:00Z'))])).open).toBe(0);
  });
});

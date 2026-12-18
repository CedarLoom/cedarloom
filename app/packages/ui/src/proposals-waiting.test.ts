import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { api } from './api.ts';
import { ProposalsWaiting } from './proposals-waiting.tsx';
import { renderView } from './render-view.ts';
import { followEvents, sharedEvents } from './watcher-events.tsx';

const answered = (count: number) => ({
  answer: {
    response: new Response(null, { status: 200 }),
    // A filed proposal waits for no one, so it never counts.
    data: {
      proposals: [
        ...Array.from({ length: count }, (_, index) => ({ id: String(index), status: 'open' })),
        { id: 'filed', status: 'filed' },
      ],
    },
  },
  kept: null,
});

const shown = (read: unknown): Promise<string> =>
  renderView('/', () => createElement(ProposalsWaiting, { client: api() }), [[['proposals'], read]]);

describe('the Inbox proposals link', () => {
  it('inbox proposals link: shows the open count as a link to the Proposals tab, hides it at zero, and shows a failed read', async () => {
    const two = await shown(answered(2));
    expect(two).toContain('href="/kaizen?tab=proposals"');
    expect(two).toContain('>2 ');
    expect(two).not.toContain('data-none');
    expect(await shown(answered(0))).toContain('data-none="true"');
    const refused = {
      answer: {
        response: new Response(null, { status: 502 }),
        error: {
          code: 'command.failed',
          params: { command: 'cedarloom proposals list --json', exitCode: 1, message: 'x' },
        },
      },
      kept: null,
    };
    const failed = await shown(refused);
    expect(failed).toContain('href="/kaizen?tab=proposals"');
    expect(failed).not.toContain('data-none');
  });

  it('inbox proposals live: a proposals.changed event or a reopened stream reads the count again, and zero hides the link', async () => {
    const queries = new QueryClient();
    let open = 2;
    const observer = new QueryObserver(queries, { queryKey: ['proposals'], queryFn: async () => answered(open) });
    const counts: ((count: number) => void)[] = [];
    observer.subscribe(({ data }) => {
      for (const seen of counts) {
        seen(data?.answer.data.proposals.filter(({ status }) => status === 'open').length ?? -1);
      }
    });
    const reads = (count: number): Promise<void> =>
      new Promise((resolve) => counts.push((seen) => seen === count && resolve()));
    await queries.fetchQuery({ queryKey: ['proposals'], queryFn: async () => answered(open) });
    const events = new EventTarget();
    const stop = followEvents(events, queries);
    open = 3;
    const three = reads(3);
    events.dispatchEvent(new Event('open'));
    await three;
    open = 0;
    const none = reads(0);
    events.dispatchEvent(new Event('proposals.changed'));
    await none;
    stop();
    expect(await shown(queries.getQueryData(['proposals']))).toContain('data-none="true"');
  });
});

describe('the watcher events shared by the tabs', () => {
  it('inbox proposals shared stream: one tab opens the stream, every tab hears it, and another tab opens it when that tab goes', async () => {
    const opened: EventTarget[] = [];
    const open = (): EventTarget & { close: () => void } => {
      const source = Object.assign(new EventTarget(), { close: () => undefined });
      opened.push(source);
      return source;
    };
    const tabs = [0, 1].map(() => sharedEvents(navigator.locks, new BroadcastChannel('cedarloom-events'), open));
    await vi.waitFor(() => expect(opened).toHaveLength(1));
    const heard = tabs.map(
      ({ events }) => new Promise((resolve) => events.addEventListener('proposals.changed', resolve, { once: true })),
    );
    opened[0]?.dispatchEvent(new Event('proposals.changed'));
    await Promise.all(heard);
    tabs[0]?.stop();
    await vi.waitFor(() => expect(opened).toHaveLength(2));
    tabs[1]?.stop();
  });
});

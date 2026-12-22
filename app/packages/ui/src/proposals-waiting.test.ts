import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { api } from './api.ts';
import { ProposalsWaiting } from './proposals-waiting.tsx';
import { renderView } from './render-view.ts';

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
});

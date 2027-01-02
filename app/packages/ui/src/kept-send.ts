import type { OwnerAnswer } from '@cedarloom/core';
import type { Api } from './api.ts';
import { changeKept, type KeptAnswer, keptAnswers } from './kept-answers.ts';
import { fateOf, type Reads } from './kept-fate.ts';
import { type Answer, type Received, received } from './load.tsx';
import { openGates } from './open-gates.ts';
import type { components } from './openapi.d.ts';
import { accepted } from './request.ts';

// When a read was made that left nothing out, else null.
const wholeAt = ({ kept, arrived }: Received<unknown>, findings: readonly unknown[]): number | null =>
  findings.length > 0 ? null : (kept?.at ?? arrived ?? null);

const gatesOf = (journal: Answer<components['schemas']['RunList']> | null): Reads['gates'] => {
  if (journal === null) return { open: [], readAt: null };
  const { runs, findings } = accepted(journal);
  return { open: openGates(runs), readAt: wholeAt(received(journal), findings) };
};

const stepsOf = (todo: Answer<components['schemas']['OwnerSteps']> | null): Reads['steps'] => {
  if (todo === null) return { open: [], readAt: null };
  const { steps, findings } = accepted(todo);
  return { open: steps, readAt: wholeAt(received(todo), findings) };
};

// What tells whether the kept answers still count, of which only the reads they need are made.
const readFor = async (client: Api, kept: readonly KeptAnswer[]): Promise<Reads> => {
  const has = (kind: OwnerAnswer['kind']): boolean => kept.some(({ answer }) => answer.kind === kind);
  const [journal, todo] = await Promise.all([
    has('gate') ? client.GET('/api/journal') : null,
    has('question') || has('plan')
      ? client.GET('/api/todo', { params: { query: has('plan') ? { fresh: '1' } : {} } })
      : null,
  ]);
  // After the fresh steps, which drop the server's answer to a plan that waits again.
  const held = await client.GET('/api/held');
  return { held: accepted(held).answers, gates: gatesOf(journal), steps: stepsOf(todo) };
};

// The most answers one request takes.
const MOST = 100;

const samePress =
  (one: KeptAnswer) =>
  ({ id, press }: KeptAnswer): boolean =>
    id === one.id && press === one.press;

/**
 * Gives the server the kept answers that still count, one tab at a time, and notes why each other was not used. Whatever
 * fails leaves them kept.
 */
export const sendKept = (
  client: Api,
  give: (answers: OwnerAnswer[]) => Promise<unknown>,
  takeBack: (ids: string[]) => Promise<unknown>,
): Promise<void> =>
  navigator.locks.request('cedarloom-kept-answers', async () => {
    const waiting = keptAnswers().filter(({ state }) => state === 'kept');
    if (waiting.length === 0) return;
    const reads = await readFor(client, waiting);
    // One may have been taken back while the app read.
    const now = keptAnswers();
    const fates = waiting.flatMap((one) => (now.some(samePress(one)) ? [{ one, fate: fateOf(one, reads) }] : []));
    const due = fates.filter(({ fate }) => fate === 'send').slice(0, MOST);
    if (due.length > 0) {
      await give(due.map(({ one }) => one.answer));
      const after = keptAnswers();
      const back = due.filter(({ one }) => !after.some(samePress(one)));
      if (back.length > 0) await takeBack(back.map(({ one }) => one.id));
    }
    changeKept((kept) =>
      kept.flatMap((one) => {
        const found = fates.find((other) => samePress(one)(other.one));
        if (found === undefined || (found.fate === 'send' && !due.includes(found))) return [one];
        return found.fate === 'send' || found.fate === 'there' ? [] : [{ ...one, state: found.fate }];
      }),
    );
  });

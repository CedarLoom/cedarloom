// The rules a repository's host lacks, offered to the user one at a time: each with the exact request, which is sent only after a yes to it.
import { createInterface } from 'node:readline/promises';
import { escaped } from '@cedarloom/shared/child';
import type { Offer } from './doctor/branch-rules.mts';

type Change = NonNullable<Offer['change']>;
export type Terminal = { say(text: string): void; ask(question: string): Promise<string>; send(change: Change): Promise<unknown> };
export const isYes = (answer: string) => /^y(es)?$/i.test(answer.trim());
// What the user answers in the terminal, and whether it is yes.
export async function answered(question: string): Promise<string> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await terminal.question(question)).trim(); } finally { terminal.close(); }
}
export const asked = async (question: string) => isYes(await answered(question));

// Which check to require: the number the user gives; none for any other answer.
async function chosen(offers: Offer[], { say, ask }: Terminal): Promise<Offer | undefined> {
  say(['checks of recent pull requests, of which one can be required (choose one that runs on every pull request, as each waits for it):', ...offers.map((o, i) => `  ${i + 1}  ${escaped(o.check ?? '')}`)].join('\n'));
  const answer = (await ask(`Which one, 1 to ${offers.length}? [none] `)).trim();
  return /^\d+$/.test(answer) ? offers[Number(answer) - 1] : undefined;
}
// How many changes were sent, and how many the host refused. A refusal ends no other offer.
export async function offerRules(offers: Offer[], terminal: Terminal): Promise<{ sent: number; failed: number }> {
  const checks = offers.filter((o) => o.check !== undefined && o.change), done = { sent: 0, failed: 0 };
  for (const offer of offers) {
    if (checks.includes(offer) && offer !== checks[0]) continue;
    const { say, ask, send } = terminal, names = escaped(offer.names.join(', '));
    if (!offer.change) { say(`not offered: ${names}: ${escaped(offer.why ?? 'no change is known')}`); continue; }
    say(`\n${names}`);
    const change = (offer === checks[0] ? await chosen(checks, terminal) : offer)?.change;
    if (!change) { say('not set'); continue; }
    say(`the change: ${escaped(`${change.method} ${change.path}`)}\n${JSON.stringify(change.body, null, 2).split('\n').map((line) => escaped(line)).join('\n')}`);
    if (!isYes(await ask('Send this change to the host? [y/N] '))) { say('not set'); continue; }
    try { await send(change); done.sent++; say('set'); } catch (e) { done.failed++; say(`not set: ${escaped((e as Error).message)}`); }
  }
  return done;
}

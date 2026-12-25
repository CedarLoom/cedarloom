// The ready label a session adds (docs/watcher/config.md#needs-human): whether actions.ready passes it for each issue the call names, at
// the issue's class, and the record of a pass, one line in choices.jsonl, of which `cedarloom choices` lists
// a notified one, and for an allowed one a line in watcher.log too.
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { stamp } from '@cedarloom/shared/log';
import { NEEDS_HUMAN, rankOf, type Answer, type Level, type NeedsHuman } from '@cedarloom/shared/ranks';
import type { Thing } from './config.mts';
import type { Risk } from '@cedarloom/shared/ranks';
import { escaped } from '@cedarloom/shared/child';
import { redact } from '@cedarloom/shared/redact';
import { stateFolder } from '@cedarloom/shared/state';

export type ReadyPass = { repo: string; issue: string | null; command: string; answer: 'allow' | 'notify'; level: NeedsHuman; risk: Risk };

// An issue a call adds the ready label to: its repository and number, null where the call does not show them as one plain name and number
// (a new issue has no number); the labels it has (none for a new issue), null where they could not be read; the labels the same command
// adds beside it.
export type ReadyTarget = { repo: string | null; n: string | null; labels: string[] | null; added: string[] };

// The answer for each target at its class (classOf; critical for an issue not read), over the labels it has: a session
// adds or removes any label but an owner's, so only the labels it has before the call can scope the row. refused: a target's answer
// is ask. passes: the others, each to be recorded (logReady) before the call runs.
export function readyDecision(targets: ReadyTarget[], command: string, classOf: (labels: string[], added: string[]) => Risk, ask: (thing: Thing, risk: Risk) => { answer: Answer; level: NeedsHuman }) {
  const passes: ReadyPass[] = [];
  let refused = false;
  for (const { repo, n, labels, added } of targets) {
    const risk = n === null || labels === null ? 'critical' : classOf(labels, added);
    const { answer, level } = ask({ repo, label: labels }, risk);
    if (answer === 'ask') refused = true;
    else passes.push({ repo: repo ?? '?', issue: n, command, answer, level, risk });
  }
  return { refused, passes };
}

// Appends the pass to choices.jsonl, and where the answer is allow to watcher.log, in the watcher's state folder whether or not the
// watcher runs. A failed write throws: the guard then refuses the command, so no pass goes unrecorded.
export function logReady({ repo, issue, command, answer, level, risk }: ReadyPass, env: NodeJS.ProcessEnv = process.env): void {
  const dir = join(stateFolder(env), 'watcher');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const at = new Date().toISOString(), task = issue === null ? repo : `${repo}#${issue}`, reason = 'a session added the ready label or queued the issue';
  // pull and row: as the watcher records what it decides (packages/watcher/src/choices.mts Decided).
  const decided = { pull: null, row: { action: 'ready', risk, answer } };
  const add = (line: object) => appendFileSync(join(dir, 'choices.jsonl'), `\n${JSON.stringify(line)}`, { mode: 0o600 });
  if (answer === 'allow') {
    appendFileSync(join(dir, 'watcher.log'), `${stamp('info', escaped(`${task}: ready label or queue entry passed by actions.ready allow: ${redact(command).slice(0, 500)}`))}\n`, { mode: 0o600 });
    return add({ at, task, reason, ...decided });
  }
  // The level that took it asks nothing at this class; the one before it is the loosest that still asks.
  return add({ at, task, reason, ask: level, asks: NEEDS_HUMAN[rankOf(level) - 1] as Level, choice: 'the issue may start', url: null, risk, ...decided });
}

// The ready label a session adds (docs/watcher/config.md#needs-human): whether actions.ready passes it for each issue the call names, at
// the issue's class, and the record of a pass, which an allowed one makes one line in watcher.log and a notified one one line in
// choices.jsonl, which `cedarloom choices` lists.
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { stamp } from '@cedarloom/shared/log';
import { NEEDS_HUMAN, rankOf, RISKS, type Answer, type Level, type NeedsHuman } from '@cedarloom/shared/ranks';
import type { Thing } from './config.mts';
import type { Risk } from '@cedarloom/shared/ranks';
import { escaped } from '@cedarloom/shared/child';
import { redact } from '@cedarloom/shared/redact';
import { stateFolder } from '@cedarloom/shared/state';

export type ReadyPass = { repo: string; issue: string | null; command: string; answer: 'allow' | 'notify'; level: NeedsHuman; risk: Risk };

// An issue a call adds the ready label to: its repository and number, null where the call does not show them as one plain name and number
// (a new issue has no number); the labels it has (none for a new issue), null where they could not be read; its body (empty for a new issue) and each one
// the same command gives it, null for one the guard cannot read.
export type ReadyTarget = { repo: string | null; n: string | null; labels: string[] | null; bodies: (string | null)[] };

// The answer for each target at its class (the highest classOf gives its labels and a body; critical for an issue not read), over the labels it has: a session
// adds or removes any label but an owner's, so only the labels it has before the call can scope the row. refused: a target's answer
// is ask. passes: the others, each to be recorded (logReady) before the call runs.
export function readyDecision(targets: ReadyTarget[], command: string, classOf: (labels: string[], body: string) => Risk, ask: (thing: Thing, risk: Risk) => { answer: Answer; level: NeedsHuman }) {
  const passes: ReadyPass[] = [];
  let refused = false;
  for (const { repo, n, labels, bodies } of targets) {
    const classes = bodies.map((body) => (n === null || labels === null || body === null ? 'critical' : classOf(labels, body)));
    const risk = classes.reduce((a, b) => (rankOf(b, RISKS) > rankOf(a, RISKS) ? b : a));
    const { answer, level } = ask({ repo, label: labels }, risk);
    if (answer === 'ask') refused = true;
    else passes.push({ repo: repo ?? '?', issue: n, command, answer, level, risk });
  }
  return { refused, passes };
}

// Appends the pass: to watcher.log where the answer is allow, else to choices.jsonl, in the watcher's state folder whether or not the
// watcher runs. A failed write throws: the guard then refuses the command, so no pass goes unrecorded.
export function logReady({ repo, issue, command, answer, level, risk }: ReadyPass, env: NodeJS.ProcessEnv = process.env) {
  const dir = join(stateFolder(env), 'watcher');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const task = issue === null ? repo : `${repo}#${issue}`;
  if (answer === 'allow') {
    appendFileSync(join(dir, 'watcher.log'), `${stamp('info', escaped(`${task}: ready label passed by actions.ready allow: ${redact(command).slice(0, 500)}`))}\n`, { mode: 0o600 });
    return;
  }
  // The level that took it asks nothing at this class; the one before it is the loosest that still asks.
  const choice = { at: new Date().toISOString(), task, reason: 'a session added the ready label', ask: level, asks: NEEDS_HUMAN[rankOf(level) - 1] as Level, choice: 'the ready label added', url: null, risk };
  appendFileSync(join(dir, 'choices.jsonl'), `\n${JSON.stringify(choice)}`, { mode: 0o600 });
}

// The owner's yes to a ticket's text before its build (autonomy.approvePlans, docs/watcher/start-order.md#your-yes-before-a-build): what was asked
// for which text, and whether the planAccepted label on the ticket answers it.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { labelRisk } from '@cedarloom/config/flow';
import { startsAt } from '@cedarloom/config/gates';
import type { Item } from '@cedarloom/contracts/tracker';
import type { Risk } from '@cedarloom/shared/ranks';
import { agentPost } from '@cedarloom/shared/thread';
import { type Config, DIR, dropLabel, edited, key, labelsOf, log, message, readJson, recordsSince, sameLabel, trackerOf, writeJson } from './common.mts';
import type { IssueTrust } from './issue-trust.mts';
import { awaitsYes } from './ready.mts';

// plan-asks.json: per ticket, by key, the hash of the title and body its owner was last asked to accept, and when by its tracker's clock.
const ASKS = join(DIR, 'plan-asks.json');
type Ask = { text: string; at: string };
// An unreadable file throws, so its tickets wait: taken as empty it would ask for each of them again.
function asks(): Record<string, Ask> {
  try { return readJson<Record<string, Ask>>(ASKS, {}); } catch (e) { throw new Error(`plan-asks.json not read: ${message(e)}`, { cause: e }); }
}
const hashOf = ({ title, body }: Pick<Item, 'title' | 'body'>) => createHash('sha256').update(JSON.stringify([title, body.replaceAll('\r\n', '\n')])).digest('hex');

// Whether a build of risk waits for the owner's yes under cfg.
export const needsYes = (cfg: Pick<Config, 'autonomy'>, risk: Risk) => startsAt(cfg.autonomy.approvePlans, risk);
// Whether the owner of ticket n of home was asked to accept a text of it.
export const wasAsked = (home: string, n: number) => asks()[key(home, n)] !== undefined;

// Why the planAccepted label item carries is no yes to its text as it is, or null where it is one: the text is the one last asked for, and an
// account whose ready label counts added the label since.
export function noYes(home: string, item: Pick<Item, 'number' | 'title' | 'body'>, trust: IssueTrust): string | null {
  const { planAccepted } = labelsOf(home), asked = asks()[key(home, item.number)];
  if (asked === undefined) return 'its owner was not asked yet';
  if (asked.text !== hashOf(item)) return 'its title or body changed since its owner was asked';
  const added = trackerOf(home).timeline(home, item.number).findLast((e) => e.event === 'labeled' && e.label !== null && sameLabel(e.label, planAccepted));
  if (!added || !trust.labels(added.actor)) return `${added?.actor ?? 'nobody known'} added it, whose labels do not count`;
  return Date.parse(added.at) >= Date.parse(asked.at) ? null : 'it was added before its owner was asked';
}

// Whether ticket i of home, as just listed, waits for the owner's yes under cfg, for the pick: one without a class does not, as its triage comes
// first. A yes is read once per change of the ticket; a failed read is none for now.
const given = new Map<string, string>();
export function unaccepted(home: string, i: Pick<Item, 'number' | 'title' | 'body' | 'labels'> & { updatedAt: string }, cfg: Pick<Config, 'autonomy'>, trust: IssueTrust): boolean {
  const names = labelsOf(home), risk = labelRisk(i.labels.map((l) => l.name), [names.risk]), at = key(home, i.number);
  if (risk === null || !needsYes(cfg, risk)) return false;
  if (!i.labels.some((l) => sameLabel(l.name, names.planAccepted))) return true;
  if (given.get(at) === i.updatedAt) return false;
  try {
    if (noYes(home, i, trust) !== null) return true;
  } catch (e) {
    log(`${at}: whether its text is accepted was not read, so it waits: ${message(e)}`, 'warn');
    return true;
  }
  given.set(at, i.updatedAt);
  return false;
}

// Why a build of item, a ticket of home as just read whose text counts, waits at risk for the owner's yes, or null where it may start, as one
// without a class (risk null) does, whose triage comes first. A label
// that is no yes (noYes) goes, and a text not asked for yet is recorded after one comment.
export function planWaits(home: string, item: Item, risk: Risk | null, cfg: Pick<Config, 'autonomy'>, trust: IssueTrust): string | null {
  if (risk === null || !needsYes(cfg, risk)) return null;
  const n = item.number, { planAccepted } = labelsOf(home), text = hashOf(item);
  if (item.labels.some((l) => sameLabel(l.name, planAccepted))) {
    const why = noYes(home, item, trust);
    if (why === null) return null;
    dropLabel(home, n, 'issue', planAccepted);
    log(`${home}#${n}: ${planAccepted} taken off: ${why}`);
  }
  if (asks()[key(home, n)]?.text !== text) {
    const tracker = trackerOf(home);
    tracker.comment(home, n, agentPost(`No build of this ticket starts before you accept its text: its risk class is \`${risk}\`, and \`autonomy.approvePlans\` is \`${cfg.autonomy.approvePlans}\`. To accept its title and body as they are now, add the label \`${planAccepted}\`. Where either changes before the build starts, CedarLoom takes the label off and asks again.`));
    // By the tracker's clock, which dates the label too: the newest comment's time, which is this one's or later.
    const at = Math.max(...tracker.comments(home, n, false).map((c) => Date.parse(c.at)).filter(Number.isFinite));
    const since = recordsSince();
    edited(ASKS, () => writeJson(ASKS, { ...Object.fromEntries(Object.entries(asks()).filter(([, a]) => a.at >= since)), [key(home, n)]: { text, at: new Date(Number.isFinite(at) ? at : Date.now()).toISOString() } satisfies Ask }));
  }
  return awaitsYes(planAccepted);
}

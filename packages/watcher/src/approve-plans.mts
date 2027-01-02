// The owner's yes to a ticket's text before its build (autonomy.approvePlans, docs/watcher/start-order.md#your-yes-before-a-build): what was asked
// for which text, and whether the planAccepted label on the ticket answers it.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { labelRisk } from '@cedarloom/config/flow';
import { startsAt } from '@cedarloom/config/gates';
import { triggerState } from '@cedarloom/config/triggers';
import type { Item } from '@cedarloom/contracts/tracker';
import { hasBuildPart } from '@cedarloom/shared/issue-text';
import type { Risk } from '@cedarloom/shared/ranks';
import { agentPost } from '@cedarloom/shared/thread';
import { addLabel, type Config, DIR, dropLabel, edited, key, labelsOf, log, mappedOf, message, NOTES, QUEUE, readJson, recordsSince, repoConfig, sameLabel, trackerOf, writeJson } from './common.mts';
import type { IssueTrust } from './issue-trust.mts';
import { taskKeyOf } from './queue.mts';
import { awaitsYes } from './ready.mts';
import { higher } from './select/issue-reads.mts';

// plan-asks.json: per ticket, by key, the hash of the title and body its owner was last asked to accept, and when by its tracker's clock.
// refined: how often the ticket had been given the refine label once the watcher added it, which it does once, for the part that says how the
// ticket will be built, recorded before the label is added; text is absent until it asked. answer: the hash of the text a `gate approve` under way names, so
// its label counts for no other text.
const ASKS = join(DIR, 'plan-asks.json');
type Ask = { text?: string; at: string; refined?: number; answer?: string | undefined };
// An unreadable file throws, so its tickets wait: taken as empty it would ask for each of them again.
function asks(): Record<string, Ask> {
  try { return readJson<Record<string, Ask>>(ASKS, {}); } catch (e) { throw new Error(`plan-asks.json not read: ${message(e)}`, { cause: e }); }
}
// The hash of a ticket's text, its title and body, which the owner's answer names.
export const textHash = ({ title, body }: Pick<Item, 'title' | 'body'>) => createHash('sha256').update(JSON.stringify([title, body.replaceAll('\r\n', '\n')])).digest('hex');

// Whether a build of risk waits for the owner's yes under cfg.
export const needsYes = (cfg: Pick<Config, 'autonomy'>, risk: Risk) => startsAt(cfg.autonomy.approvePlans, risk);
// Whether the owner of ticket n of home was asked to accept a text of it.
export const wasAsked = (home: string, n: number) => asks()[key(home, n)]?.text !== undefined;
const refineCount = (home: string, n: number) => trackerOf(home).timeline(home, n).filter((e) => e.event === 'labeled' && e.label !== null && sameLabel(e.label, labelsOf(home).refine)).length;
// Whether the refine label of ticket n of home is the one the watcher added itself, which nobody added again since. Its account is often the
// owner's, so the label's adder alone does not tell.
export const refineAdded = (home: string, n: number) => {
  const refined = asks()[key(home, n)]?.refined;
  return refined !== undefined && refineCount(home, n) <= refined;
};
// An entry with refined is never dropped: without it the watcher's own label would pass for a person's (parts-repositories.mts).
// fields go over the entry as it is now: another process may have written it meanwhile.
function keep(at: string, fields: Partial<Ask>) {
  const since = recordsSince();
  edited(ASKS, () => {
    const all = asks();
    writeJson(ASKS, { ...Object.fromEntries(Object.entries(all).filter(([, a]) => a.refined !== undefined || a.at >= since)), [at]: { at: new Date().toISOString(), ...all[at], ...fields } });
  });
}
// Binds the planAccepted label that `gate approve` adds to ticket n of home to the text whose hash is answer, until undefined ends it.
export const bindAnswer = (home: string, n: number, answer: string | undefined) => keep(key(home, n), { answer });
const OTHER_TEXT = 'the approval that added it names another text';

// Why the planAccepted label item carries is no yes to its text as it is, or null where it is one: the text is the one last asked for, and an
// account whose ready label counts added the label since.
function noYes(home: string, item: Pick<Item, 'number' | 'title' | 'body'>, trust: IssueTrust): string | null {
  const { planAccepted } = labelsOf(home), asked = asks()[key(home, item.number)];
  if (asked?.text === undefined) return 'its owner was not asked yet';
  if (asked.text !== textHash(item)) return 'its title or body changed since its owner was asked';
  const added = trackerOf(home).timeline(home, item.number).findLast((e) => e.event === 'labeled' && e.label !== null && sameLabel(e.label, planAccepted));
  if (!added || !trust.labels(added.actor)) return `${added?.actor ?? 'nobody known'} added it, whose labels do not count`;
  if (Date.parse(added.at) < Date.parse(asked.at)) return 'it was added before its owner was asked';
  return asked.answer === undefined || asked.answer === asked.text ? null : OTHER_TEXT;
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

// Whether the refine label of a ticket of home that waits starts a refine run under cfg.
const refinesAt = (home: string, cfg: Pick<Config, 'flow' | 'sources' | 'workMode'>) => !mappedOf(home) && triggerState(cfg, 'refine').on;

// The plan of ticket item of home, as just read, that waits for its owner's answer: textHash, which the answer names, risk, and when its owner was
// asked (at); or why none waits. link: the lowest class of the chain's next run that waits to start on it (chains.mts chainLinks), whose session
// label is the chain's. listed: the watcher lists it for a start now; else its ready label, the queue or the watcher's last note says so, as a
// queued ticket's blocker has the note alone.
export type Plan = { textHash: string; risk: Risk; at: string };
export function waitingPlan(home: string, item: Pick<Item, 'number' | 'title' | 'body' | 'labels'>, cfg: Pick<Config, 'autonomy' | 'flow' | 'sources' | 'workMode'>, link: Risk | undefined, listed = false): Plan | string {
  const names = labelsOf(home), at = key(home, item.number), asked = asks()[at], has = (name: string) => item.labels.some((l) => sameLabel(l.name, name));
  if (asked?.text === undefined) return 'its owner was not asked to accept its text';
  const own = labelRisk(item.labels.map((l) => l.name), [names.risk]), risk = link === undefined ? own : higher(own ?? 'high', link);
  if (risk === null || !needsYes(cfg, risk)) return 'its build waits for no yes';
  const held = [names.planAccepted, ...(link === undefined ? [names.session] : []), names.needsHuman, names.deferred, ...(!has(names.session) && refinesAt(home, cfg) ? [names.refine] : [])].find(has);
  if (held !== undefined) return `it has ${held}`;
  const noted = () => readJson<{ key: string; hold: string | null }[]>(NOTES, []).some((n) => n.hold === 'owner' && n.key.toLowerCase() === `${at} plan`);
  if (!listed && link === undefined && !has(names.ready) && !readJson<string[]>(QUEUE, []).some((e) => taskKeyOf(e) === at) && !noted()) return `it has no ${names.ready} and is not queued`;
  const text = textHash(item);
  return text === asked.text ? { textHash: text, risk, at: asked.at } : 'its title or body changed since its owner was asked, and the watcher asks again';
}
// The config a ticket of home builds under, as the default branch of its repository sets it.
export function buildConfig(home: string): Config {
  const repo = mappedOf(home)?.repo ?? home, read = repoConfig(repo);
  if (!read) throw new Error(`${repo}: its default branch was not read`);
  return read.cfg;
}

// The tickets planWaits last said wait for a refine run, by key: picked for a build already, so their refine run starts whoever they are
// assigned to (issues.mts pollLabelRuns).
export const awaitRefine = new Set<string>();

// Why a build of item, a ticket of home as just read whose text counts, waits at risk for the owner's yes, or null where it may start, as one
// without a class (risk null) does, whose triage comes first. A label
// that is no yes (noYes) goes, and a text not asked for yet is recorded after one comment. While the trigger refine is on, a ticket of the
// repository no run holds waits instead for builtin/refine where it has the refine label, which the watcher adds once before it asks for a
// text without the part that says how it will be built.
export function planWaits(home: string, item: Item, risk: Risk | null, cfg: Pick<Config, 'autonomy' | 'flow' | 'sources' | 'workMode'>, trust: IssueTrust): string | null {
  if (risk === null || !needsYes(cfg, risk)) return null;
  const n = item.number, { planAccepted } = labelsOf(home), text = textHash(item);
  if (item.labels.some((l) => sameLabel(l.name, planAccepted))) {
    const why = noYes(home, item, trust);
    if (why === null) return null;
    dropLabel(home, n, 'issue', planAccepted);
    if (why === OTHER_TEXT) bindAnswer(home, n, undefined);
    log(`${home}#${n}: ${planAccepted} taken off: ${why}`);
  }
  const at = key(home, n), asked = asks()[at], { refine, session } = labelsOf(home), has = (name: string) => item.labels.some((l) => sameLabel(l.name, name));
  const refines = !has(session) && refinesAt(home, cfg);
  awaitRefine.delete(at);
  if (refines) {
    const refining = `it waits for a refine run to write how it will be built (${refine})`;
    if (has(refine)) {
      awaitRefine.add(at);
      return refining;
    }
    if (asked?.text !== text && !hasBuildPart(item.body)) {
      const count = refineCount(home, n);
      // Fewer than recorded: the label of an earlier try never came on.
      if (asked?.refined === undefined || count < asked.refined) {
        keep(at, { refined: count + 1 });
        addLabel(home, n, 'issue', refine);
        awaitRefine.add(at);
        return refining;
      }
    }
  }
  if (asked?.text !== text) {
    const tracker = trackerOf(home);
    tracker.comment(home, n, agentPost(`No build of this ticket starts before you accept its text: its risk class is \`${risk}\`, and \`autonomy.approvePlans\` is \`${cfg.autonomy.approvePlans}\`. To accept its title and body as they are now, add the label \`${planAccepted}\`.${refines ? ` To have it written again, comment what to change and add the label \`${refine}\`: a comment alone starts nothing.` : ''} Where either changes before the build starts, CedarLoom takes the label off and asks again.`));
    // By the tracker's clock, which dates the label too: the newest comment's time, which is this one's or later.
    const said = Math.max(...tracker.comments(home, n, false).map((c) => Date.parse(c.at)).filter(Number.isFinite));
    keep(at, { text, at: new Date(Number.isFinite(said) ? said : Date.now()).toISOString() });
  }
  return awaitsYes(planAccepted);
}

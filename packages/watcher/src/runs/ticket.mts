// What a flow run writes back to its ticket: the text its refine step drafted, its risk label and the other parts of a split idea.
import { labelRisk, type TransitionOutcome } from '@cedarloom/config/flow';
import { RATE_LIMIT } from '@cedarloom/config/policy';
import { STEP_PENDING } from '@cedarloom/flow/flow-exec';
import { readArtifact, type RunState } from '@cedarloom/flow/journal';
import { postedText } from '@cedarloom/providers/registry';
import { numberFromUrl, parseBlockerRef } from '@cedarloom/providers/tracker/issue';
import { authorLogin } from '@cedarloom/shared/precheck';
import type { Risk } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { agentPost } from '@cedarloom/shared/thread';
import { issueLoginAt } from '../branch-rules.mts';
import { addLabel, dropLabel, labelsOf, log, message, namesOf, trackerOf } from '../common.mts';
import { fenced } from '../merge/comments.mts';
import { refOf } from '../queue.mts';
import { isOwnAuthor } from '../records/pull-request.mts';
import { higher, labelRunOf } from '../select/issue-reads.mts';
import { runDraft } from './draft.mts';
import { issueHome, recordJson } from './facts.mts';
import { runPlan } from './plan.mts';

export type Text = { title: string; body: string };
type Parts = NonNullable<NonNullable<ReturnType<typeof runDraft>>['parts']>;
const READ = 'ticket-read';
// Says that the run wrote its ticket: a change of the ticket since is its owner's, and what is left of the step goes on beside it.
const WRITTEN = 'ticket-written';
// The name a part's blockedBy gives the ticket itself, the first part.
const TICKET = 'ticket';
const CHANGED = 'the ticket was changed while the run refined it, so nothing was written';
const same = (a: Text, b: Text) => a.title.trim() === b.title.trim() && a.body.replaceAll('\r\n', '\n').trim() === b.body.replaceAll('\r\n', '\n').trim();

// Records the ticket's text as step's worker is briefed with it, in a run whose plan writes the ticket (write-ticket), which then
// overwrites that text alone.
export function recordRead(state: RunState, step: string, ticket: Text) {
  if (runPlan(state).steps.some((s) => s.kind === 'script' && s.script === 'write-ticket')) recordJson(state.runId, `ticket-read-${step}.json`, READ, step, ticket);
}

// Gives issue n of home, which has the labels has, the risk label of risk or keeps its higher one.
function raiseRisk(home: string, n: number, has: readonly string[], risk: Risk) {
  const prefix = labelsOf(home).risk, now = labelRisk(has, [prefix]);
  if (now !== null && higher(now, risk) === now) return;
  addLabel(home, n, 'issue', `${prefix}:${risk}`);
  for (const l of has) if (now !== null && labelRisk([l], [prefix]) === now) dropLabel(home, n, 'issue', l);
}

// The issues that block each of parts: the number of a part still to file is found by its id in filed, the ticket's own under TICKET. Throws
// at a name that is neither one of them nor an issue reference.
const blockersOf = (state: RunState, home: string, part: Parts[number], filed: ReadonlyMap<string, number>) => (part.blockedBy ?? []).map((name) => {
  const number = filed.get(name);
  if (number !== undefined) return { repo: home, number };
  const ref = parseBlockerRef(name.replace(/^#/, ''), home, state.key);
  // A mistyped part id, as part-9, reads as the key of another tracker's issue.
  if (ref.keyForm !== state.key) throw new Error(`${JSON.stringify(name)} is no issue reference`);
  return ref;
});

// Why the run files none of parts, or null where it may: only a run the refine label started does, and each blocker has to be known.
function unfileable(state: RunState, home: string, n: number, parts: Parts): string | null {
  if (!parts.length) return null;
  if (labelRunOf(state.branch, n) !== 'refine') return `the draft splits the ticket into parts, which only a run that the label ${labelsOf(home).refine} started files`;
  if (parts.some((p) => p.id === TICKET)) return `the draft names a part ${TICKET}, which stands for the ticket itself`;
  const known = new Map([TICKET, ...parts.map((p) => p.id)].map((id) => [id, n]));
  for (const p of parts) try { blockersOf(state, home, p, known); } catch (e) { return `blockedBy of the draft's part ${p.id}: ${message(e)}`; }
  return null;
}

// Files each of parts as an issue of its own with its blockers, labelled plan and never ready, and gives a line on each for the ticket's
// comment. A part that a stopped step filed is found by its marker line among the newest issues of the watcher's own login or App, as anyone may write that line.
function fileParts(state: RunState, home: string, n: number, parts: Parts, appBot: string | null | undefined): string[] {
  if (!parts.length) return [];
  const tracker = trackerOf(home), self = issueLoginAt(home, {});
  const recent = tracker.list(home, { state: 'all', limit: 100 });
  const filed = new Map([[TICKET, n]]);
  for (const [i, p] of parts.entries()) {
    const marker = `Part ${i + 2} of ${parts.length + 1} of ${refOf(home, n, state.key)}, which CedarLoom flow run ${state.runId} split.`;
    const found = recent.find((issue) => {
      if (!issue.body.split(/\r?\n/).includes(marker)) return false;
      const { author } = tracker.read(home, issue.number, false);
      // It may be the part itself, so nothing is filed beside it until that is known.
      if (appBot === undefined && authorLogin(author).endsWith('[bot]')) throw new Error(`a bot wrote ${refOf(home, issue.number, state.key)}, which names a part of the ticket, and the GitHub App bot login was not read`);
      return isOwnAuthor(author, self, appBot);
    });
    const number = found?.number ?? numberFromUrl(tracker.create(home, p.title, [labelsOf(home).plan], agentPost(`${p.body.trimEnd()}\n\n${marker}`)), home);
    if (number === null) throw new Error(`the tracker gave no number for the new issue of part ${p.id}`);
    filed.set(p.id, number);
  }
  return parts.map((p) => {
    const number = filed.get(p.id)!, blockers = blockersOf(state, home, p, filed);
    const has = blockers.length ? tracker.blockers(home, number, false) : [];
    const refused = blockers.filter((b) => {
      if (has.some((h) => h.number === b.number && sameRepo(h.repo, b.repo))) return false;
      try { tracker.addBlocker(home, number, tracker.id(b.repo, b.number)); return false; } catch (e) {
        const why = `${message(e)} ${String((e as { stderr?: unknown }).stderr ?? '')}`;
        // A tracker without such links, as GitLab's free tier, or without that issue refuses each try.
        if (!/HTTP (?:403|404|422)\b/.test(why) || RATE_LIMIT.test(why)) throw e;
        log(`${refOf(home, number, state.key)}: blocker ${refOf(b.repo, b.number, state.key)} not set: ${message(e)}`, 'warn');
        return true;
      }
    });
    const names = (list: typeof blockers) => list.map((b) => refOf(b.repo, b.number, state.key)).join(', ');
    return `- ${refOf(home, number, state.key)}${blockers.length ? `, blocked by ${names(blockers)}` : ''}${refused.length ? ` (the tracker refused the link to ${names(refused)}: start it after that yourself)` : ''}`;
  });
}

// Runs the write-ticket step once more, each write only where the ticket lacks it, so a stopped one goes on: ok, rejected where the
// ticket changed since the draft's worker read it, and pending while the tracker does not answer. appBot: the App bot's login, undefined
// while unread.
export function writeTicket(state: RunState, step: string, appBot?: string | null): { outcome: TransitionOutcome; output?: unknown } | typeof STEP_PENDING {
  const n = state.issue, home = issueHome(state);
  if (n === null) return { outcome: 'ok', output: 'the run has no ticket to write' };
  const { ticket: draft, parts = [] } = runDraft(state) ?? {}, art = state.artifacts.findLast((a) => a.kind === READ);
  if (!draft || !art) return { outcome: 'fail', output: `the run has no ${draft ? 'record of the text its draft was made from' : 'draft of the ticket'}` };
  const refused = unfileable(state, home, n, parts);
  if (refused !== null) return { outcome: 'fail', output: refused };
  try {
    const read = JSON.parse(readArtifact(state.runId, art.id).toString('utf8')) as Text;
    const item = trackerOf(home).read(home, n, false), has = item.labels.map((l) => l.name), names = labelsOf(home);
    // As the tracker will hold it, so the next poll finds it written.
    const text = { title: draft.title ?? read.title, body: postedText(namesOf(home).issues, draft.body) };
    const risk = draft.risk ?? labelRisk(has, [names.risk]);
    if (risk === null) return { outcome: 'fail', output: 'the draft names no risk class, and the ticket has no risk label' };
    if (!state.artifacts.some((a) => a.kind === WRITTEN)) {
      if (!same(item, text)) {
        if (!same(item, read)) {
          // Else the owner's text is refined again once they lift their label.
          dropLabel(home, n, 'issue', names.refine);
          return { outcome: 'rejected', output: CHANGED };
        }
        trackerOf(home).edit(home, n, text);
      }
      recordJson(state.runId, 'ticket-written.json', WRITTEN, step, text);
    }
    raiseRisk(home, n, has, risk);
    const others = fileParts(state, home, n, parts, appBot);
    const heading = `CedarLoom flow run ${state.runId} refined this ticket.`;
    if (!trackerOf(home).comments(home, n, false).some((c) => c.body?.includes(heading))) {
      const what = state.steps.findLast((s) => s.summary)?.summary;
      const split = others.length ? `\n\nThis ticket is now the first part. The other parts are tickets of their own, without the label \`${names.ready}\`:\n\n${others.join('\n')}` : '';
      trackerOf(home).comment(home, n, agentPost(`${heading}${what ? ` What changed:\n\n${fenced(what)}` : ''}${split}`));
    }
    dropLabel(home, n, 'issue', names.refine);
    return { outcome: 'ok' };
  } catch (e) {
    log(`${state.repo} flow run ${state.runId} step ${step}: tried again next poll: ${message(e)}`, 'warn');
    return STEP_PENDING;
  }
}
// What the owner reads where the run ended as its ticket changed under its refine step, null for any other end.
export const rewrittenNote = (state: RunState): string | null => (state.steps.at(-1)?.transition === 'rejected' && state.steps.at(-1)?.step === writeStep(state) ? `${CHANGED[0]!.toUpperCase()}${CHANGED.slice(1)}. Add \`${labelsOf(issueHome(state)).refine}\` to have your text refined.` : null);
const writeStep = (state: RunState) => { try { return runPlan(state).steps.find((s) => s.kind === 'script' && s.script === 'write-ticket')?.id; } catch { return undefined; } };

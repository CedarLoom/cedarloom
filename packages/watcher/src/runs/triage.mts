// The triage step of a flow run: the risk and priority labels of the run's ticket, and the question to its owner where the text is too thin to
// build from, or the ticket is large and worth little. A run of no ticket triages the repository's open ones (../triage-open.mts).
// The model's answer (../triage.mts) and the question are in the journal before the tracker shows anything, so a restart asks neither twice.
import { takenAt } from '@cedarloom/config/config';
import { labelRisk, type TransitionOutcome } from '@cedarloom/config/flow';
import { STEP_PENDING } from '@cedarloom/flow/flow-exec';
import { appendEvent, type QuestionState, readArtifact, type RunState } from '@cedarloom/flow/journal';
import { size } from '@cedarloom/shared/issue-text';
import { choiceIn } from '@cedarloom/shared/question';
import { type Risk, RISKS } from '@cedarloom/shared/ranks';
import { agentPost } from '@cedarloom/shared/thread';
import { answerByline } from '../byline.mts';
import { addLabel, type Config, labelsOf, log, message, ownerLabel, ownerLift, repoConfig, sameLabel, trackerOf } from '../common.mts';
import { defaulted, labelTimes, recordAsk } from '../ends.mts';
import { fenced, questionComment } from '../merge/comments.mts';
import { OUTSIDE, uncounted, UNTRUSTED } from '../issue-trust.mts';
import { priority } from '../ready.mts';
import type { NoTriage, Triage } from '../triage.mts';
import { triageOpen } from '../triage-open.mts';
import { askTriage, setMissing, ticketOf } from '../triage-tickets.mts';
import { askedOf, replyFields } from './decisions.mts';
import { issueHome, recordJson, startedText } from './facts.mts';

// The journal's id of the question, and the kind of the artifact that holds the model's answer or why there is none.
export const TRIAGE_QUESTION = 'triage';
const TRIAGE = 'triage';
// The answers to the question on a thin ticket and to the one on a large ticket worth little, by letter; the first is recommended.
const REFINE = 'Refine it first', SMALLER = 'Make it smaller', AS_IS = 'Build it as it is', DROP = 'Drop it';
const THIN = [REFINE, AS_IS], LOW = [SMALLER, AS_IS, DROP];
// low: whether the ticket was of size L and without a priority label as its triage suggested cl:p3.
type Found = (Triage & { low: boolean }) | NoTriage;
type End = { outcome: TransitionOutcome; output?: unknown };

const foundOf = (state: RunState): Found | null => {
  const art = state.artifacts.findLast((a) => a.kind === TRIAGE);
  const found = art ? JSON.parse(readArtifact(state.runId, art.id).toString('utf8')) as Found : null;
  // One of a class this version does not name counts as none, as no answer is set for it.
  return found && 'risk' in found && !RISKS.includes(found.risk) ? null : found;
};
// What the owner of a ticket reads where its triage ended the run: no class came of it, or its text is too thin and no question can be asked
// there, or its owner drops it. Null for any other run.
export function triageNote(state: RunState): string | null {
  const found = foundOf(state);
  if (found === null) return null;
  const { risk } = labelsOf(issueHome(state));
  if ('problem' in found && [UNTRUSTED, OUTSIDE].includes(found.problem)) return `Its triage did not read it: ${found.problem}. No worker builds from such a text, whatever label the ticket has.`;
  if ('problem' in found) return `Its triage gave no risk class: ${found.problem}. Set one of the labels ${RISKS.map((r) => `\`${risk}:${r}\``).join(', ')} on it: with one, the build starts without a triage.`;
  if (state.questions[TRIAGE_QUESTION]?.answer === DROP) return 'You chose to drop it, so nothing builds it. CedarLoom closes no ticket: close it yourself.';
  if (state.tracker === null || (found.enough && !found.low)) return null;
  return `${[...(found.low ? [lowPoint(found)] : []), ...(found.enough ? [] : [openPoints(found)])].join('\n\n')}\n\nChange its text first: the next start builds it as it is.`;
}
const lowPoint = ({ value }: Triage) => `The ticket is large (size L), and its triage suggests the lowest priority, \`cl:p3\`:\n\n${fenced(value)}`;
const openPoints = ({ missing }: Triage) => `A worker would have to guess these points of the ticket:\n\n${fenced(missing.map((m) => `- ${m}`).join('\n'))}`;

// The question found leaves for the ticket's owner, null for none.
const questionOf = (found: Triage & { low: boolean }): { kind: 'large ticket' | 'thin ticket'; options: string[]; prompt: string } | null => {
  const open = found.enough ? [] : [openPoints(found)];
  if (found.low) return { kind: 'large ticket', options: LOW, prompt: [lowPoint(found), ...open, 'Should CedarLoom make the ticket smaller first, build it as it is, or drop it? You can also change its text and then answer.'].join('\n\n') };
  return found.enough ? null : { kind: 'thin ticket', options: THIN, prompt: [...open, 'Should CedarLoom refine the ticket first, or build it as it is? You can also change its text and then answer.'].join('\n\n') };
};
const WHY: Record<string, string> = { [REFINE]: 'A refined ticket says what done means, so the worker guesses nothing.', [SMALLER]: 'The part worth building first costs less, and the rest can wait.' };
// The owner's label, and the line of the stop at the ticket's class, both once.
function held(repo: string, n: number, runId: string, risk: Risk, answers: Config['answers']) {
  ownerLabel(repo, n, 'issue', `flow run ${runId} asked how to go on with this ticket before its build`);
  recordAsk({ repo, n, issue: true, reason: 'its triage asked how to go on', action: 'questions', risk }, answers);
}
// Puts the question on the ticket, then the owner's label.
function post(state: RunState, n: number, prompt: string, options: readonly string[], risk: Risk, answers: Config['answers']) {
  const repo = state.repo ?? '';
  trackerOf(repo).comment(repo, n, agentPost(questionComment({ text: prompt, options: { A: { label: options[0]! }, B: { label: options[1]! }, ...(options[2] === undefined ? {} : { C: { label: options[2] } }) }, recommended: 'A', why: WHY[options[0]!]! })));
  held(repo, n, state.runId, risk, answers);
}

// The owner's answer to the open question asked, null while there is none: the refine label, a reply, or the owner's label lifted by hand, which
// builds the ticket as it is unless a reply says otherwise. A reply that names no option adds to the ticket, so the first option's refining comes first and
// reads it. Where resumeOnReply is off, a reply counts only once the owner's label is gone. A question the ticket does not show yet is
// posted.
function answerOf(state: RunState, n: number, asked: QuestionState, { resumeOnReply, answers }: Config): { answer: string; actor?: string; text?: string } | null {
  const repo = state.repo ?? '', names = labelsOf(repo), options = asked.options ?? THIN, first = options[0]!;
  const has = trackerOf(repo).read(repo, n, false).labels.map((l) => l.name);
  if (has.some((l) => sameLabel(l, names.refine))) return { answer: first };
  const found = askedOf(repo, n, asked), triage = foundOf(state), risk = triage && 'risk' in triage ? triage.risk : 'medium';
  if (!found) { post(state, n, asked.prompt, options, risk, answers); return null; }
  const waits = has.some((l) => sameLabel(l, names.needsHuman));
  const { question, reply } = found;
  const lifted = !waits && Date.parse(labelTimes(repo, n, true)('unlabeled', names.needsHuman) ?? '') >= Date.parse(question.at);
  if (reply && (lifted || resumeOnReply)) return { answer: options['ABC'.indexOf(choiceIn(question.body, reply.body)?.letter ?? 'A')] ?? first, ...replyFields(reply) };
  if (lifted) return { answer: AS_IS };
  // The question's post stopped before its label.
  if (!waits) held(repo, n, state.runId, risk, answers);
  return null;
}

// Runs the triage step once more: ok where the ticket has its class and may go on, fail where its owner has to act on it first, pending while
// a question is open or the tracker did not answer.
export async function runTriage(runId: string, state: RunState, step: string, appBot: string | null | undefined): Promise<End | typeof STEP_PENDING> {
  const n = state.issue;
  if (n === null) return triageRun(state, step, appBot);
  const home = issueHome(state), repo = state.repo ?? '', names = labelsOf(home);
  try {
    const cfg = repoConfig(repo)?.cfg;
    if (!cfg) throw new Error('its default branch was not read');
    const asked = state.questions[TRIAGE_QUESTION];
    if (asked) {
      let answer = asked.answer ?? null;
      if (asked.status === 'open') {
        const given = answerOf(state, n, asked, cfg);
        if (given === null) return STEP_PENDING;
        appendEvent(runId, { event: 'question.answered', questionId: TRIAGE_QUESTION, ...given, ...answerByline(repo, given.actor) });
        ({ answer } = given);
      }
      if (answer === DROP) return { outcome: 'fail', output: 'its owner drops the ticket' };
      if (answer === REFINE || answer === SMALLER) addLabel(home, n, 'issue', names.refine);
      if (trackerOf(repo).read(repo, n, false).labels.some((l) => sameLabel(l.name, names.needsHuman))) try { ownerLift(repo, n, 'issue'); } catch (e) { log(`${repo}#${n}: ${names.needsHuman} not removed after the answer: ${message(e)}`, 'warn'); }
      return { outcome: 'ok' };
    }
    let found = foundOf(state);
    if (!found) {
      // A class someone set since the run started needs no model.
      if (labelRisk(trackerOf(home).read(home, n, false).labels.map((l) => l.name), [names.risk]) !== null) return { outcome: 'ok' };
      const { item, text, trusted, waits } = ticketOf(repo, home, n, cfg, appBot, startedText(state));
      if (waits) throw new Error('a bot wrote or edited the ticket, and the GitHub App bot login was not read');
      const one = trusted ? (await askTriage(repo, home, [{ id: n, text }])).get(n)! : { problem: uncounted(item) };
      found = 'problem' in one ? one : { ...one, low: one.priority === 3 && priority(item.labels) === null && size(item.body) === 'L' };
      recordJson(runId, 'triage.json', TRIAGE, step, found);
    }
    if ('problem' in found) return { outcome: 'fail', output: found.problem };
    // Before the question is in the journal, after which this step only waits for its answer.
    setMissing(home, n, found);
    const question = questionOf(found);
    if (question === null) return { outcome: 'ok' };
    if (state.tracker !== null) return { outcome: 'fail', output: found.enough ? 'the ticket is large and worth little' : 'the ticket is too thin to build from' };
    const { kind, options, prompt } = question, level = takenAt(cfg.answers, 'questions', found.risk);
    if (level === null) {
      appendEvent(runId, { event: 'question.asked', questionId: TRIAGE_QUESTION, prompt, options, step });
      post(state, n, prompt, options, found.risk, cfg.answers);
      return STEP_PENDING;
    }
    addLabel(home, n, 'issue', names.refine);
    const points = [...(found.low ? [lowPoint(found)] : []), ...(found.enough ? [] : [openPoints(found)])].join('\n\n');
    defaulted({ repo, n, issue: true, kind, ask: level, risk: found.risk, reason: found.low ? 'it is large and its triage suggests the lowest priority' : 'its text leaves open what a worker needs to build it' }, () => trackerOf(repo).comment(repo, n, agentPost(`CedarLoom ${found.low ? 'makes this ticket smaller' : 'refines this ticket'} before it builds it, and takes that default in place of asking you. ${points}`)));
    return { outcome: 'ok' };
  } catch (e) {
    log(`${repo} flow run ${runId} step ${step}: tried again next poll: ${message(e)}`, 'warn');
    return STEP_PENDING;
  }
}

// Runs the triage step of a run of no ticket once more: one call for open tickets of its repository that lack a label, pending until none is left.
async function triageRun(state: RunState, step: string, appBot: string | null | undefined): Promise<End | typeof STEP_PENDING> {
  const repo = state.repo ?? '';
  try {
    const cfg = repoConfig(repo)?.cfg;
    if (!cfg) throw new Error('its default branch was not read');
    return (await triageOpen(repo, cfg, { run: state.runId, appBot })).length ? STEP_PENDING : { outcome: 'ok' };
  } catch (e) {
    log(`${repo} flow run ${state.runId} step ${step}: tried again next poll: ${message(e)}`, 'warn');
    return STEP_PENDING;
  }
}

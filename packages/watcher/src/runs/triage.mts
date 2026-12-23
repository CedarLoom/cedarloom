// The triage step of a flow run: the risk label of the run's ticket, and the question to its owner where the text is too thin to build from.
// The model's answer (../triage.mts) and the question are in the journal before the tracker shows anything, so a restart asks neither twice.
import { fileURLToPath } from 'node:url';
import { levelAt } from '@cedarloom/config/config';
import { labelRisk, type TransitionOutcome } from '@cedarloom/config/flow';
import { STEP_PENDING } from '@cedarloom/flow/flow-exec';
import { appendEvent, type QuestionState, readArtifact, type RunState } from '@cedarloom/flow/journal';
import { writers } from '@cedarloom/shared/precheck';
import { choiceIn } from '@cedarloom/shared/question';
import type { Risk } from '@cedarloom/shared/ranks';
import { agentPost } from '@cedarloom/shared/thread';
import { addLabel, askOf, type Config, labelsOf, log, message, ownerLabel, ownerLift, repoConfig, repositoryOf, sameLabel, trackerOf } from '../common.mts';
import { defaulted, labelTimes } from '../ends.mts';
import { fenced, questionComment } from '../merge/comments.mts';
import { issueTrust, UNTRUSTED } from '../issue-trust.mts';
import { threadText } from '../ready.mts';
import type { Triage } from '../triage.mts';
import { askedOf, replyFields } from './decisions.mts';
import { issueHome, recordJson, run } from './facts.mts';

const CHILD = fileURLToPath(new URL('../triage.mts', import.meta.url));
// Past the child's two calls (CALL_MS).
const CHILD_MS = 4 * 60_000;
// The journal's id of the question, and the kind of the artifact that holds the model's answer or why there is none.
export const TRIAGE_QUESTION = 'triage';
const TRIAGE = 'triage';
const REFINE = 'Refine it first', AS_IS = 'Build it as it is';
type Found = Triage | { problem: string };
type End = { outcome: TransitionOutcome; output?: unknown };

const foundOf = (state: RunState): Found | null => {
  const art = state.artifacts.findLast((a) => a.kind === TRIAGE);
  return art ? JSON.parse(readArtifact(state.runId, art.id).toString('utf8')) as Found : null;
};
// What the owner of a ticket reads where its triage ended the run: no class came of it, or its text is too thin and no question can be asked
// there. Null for any other run.
export function triageNote(state: RunState): string | null {
  const found = foundOf(state);
  if (found === null) return null;
  const { risk } = labelsOf(issueHome(state));
  if ('problem' in found) return `Its triage gave no risk class: ${found.problem}. Set one of the labels \`${risk}:routine\`, \`${risk}:elevated\` and \`${risk}:critical\` on it: with one, the build starts without a triage.`;
  return found.enough || state.tracker === null ? null : `${openPoints(found)}\n\nAdd what is missing to its text first: the next start builds it as it is.`;
}
const openPoints = ({ missing }: Triage) => `A worker would have to guess these points of the ticket:\n\n${fenced(missing.map((m) => `- ${m}`).join('\n'))}`;

// Sets the risk label of issue n of home where it has none: a label that is there stands, whoever set it.
function setRisk(home: string, n: number, risk: Risk) {
  const prefix = labelsOf(home).risk;
  if (labelRisk(trackerOf(home).read(home, n, false).labels.map((l) => l.name), [prefix]) === null) addLabel(home, n, 'issue', `${prefix}:${risk}`);
}

// The ticket as the build's worker reads it: its title, its text and the comments of trusted authors. Null where its
// text does not count (issue-trust.mts); in the repository's own tracker the start judged its author, so only who edited it is asked.
function ticketText(state: RunState, n: number, cfg: Config, appBot: string | null | undefined): string | null {
  const home = issueHome(state), repo = state.repo ?? '', inside = state.tracker === null;
  const trust = issueTrust({ repo, home, cfg, appBot, writes: writers((login) => repositoryOf(repo).permission(repo, login)) });
  const item = trackerOf(home).read(home, n, true);
  if (trust.waits(item)) throw new Error('a bot wrote or edited the ticket, and the GitHub App bot login was not read');
  if (!(inside ? trust.edits(item) : trust.issue(item))) return null;
  return `${item.title}\n\n${threadText(item, trackerOf(home).comments(home, n, false), (post) => post === item || trust.post(post))}`;
}

// The model's triage of the run's ticket, or why there is none; the child's own words stay in the watcher's log, as they can name this machine's paths.
async function ask(state: RunState, text: string): Promise<Found> {
  try {
    const child = run(process.execPath, [CHILD, state.repo ?? ''], { encoding: 'utf8', timeout: CHILD_MS, killSignal: 'SIGKILL', maxBuffer: 1 << 20, windowsHide: true });
    child.child.stdin?.end(text);
    return JSON.parse((await child).stdout) as Triage;
  } catch (e) {
    const said = String((e as { stderr?: unknown }).stderr ?? '').trim().split('\n').at(-1) || message(e);
    log(`${state.repo} flow run ${state.runId}: its ticket got no triage: ${said}`, 'warn');
    return { problem: 'no usable answer of a model' };
  }
}

const promptOf = (found: Triage) => `${openPoints(found)}\n\nShould CedarLoom refine the ticket first, or build it as it is? You can also change its text and then answer.`;
// Puts the question on the ticket, then the owner's label.
function post(state: RunState, n: number, prompt: string) {
  const repo = state.repo ?? '';
  trackerOf(repo).comment(repo, n, agentPost(questionComment({ text: prompt, options: { A: { label: REFINE }, B: { label: AS_IS } }, recommended: 'A', why: 'A refined ticket says what done means, so the worker guesses nothing.' })));
  ownerLabel(repo, n, 'issue', `flow run ${state.runId} asked whether to refine this ticket before its build`);
}

// The owner's answer to the open question asked, null while there is none: the refine label, a reply, or the owner's label lifted by hand, which
// builds the ticket as it is unless a reply says otherwise. A reply that names no option adds to the ticket, so refining comes first and
// reads it. Where resumeOnReply is off, a reply counts only once the owner's label is gone. A question the ticket does not show yet is
// posted.
function answerOf(state: RunState, n: number, asked: QuestionState, { resumeOnReply }: Config): { answer: string; actor?: string; text?: string } | null {
  const repo = state.repo ?? '', names = labelsOf(repo);
  const has = trackerOf(repo).read(repo, n, false).labels.map((l) => l.name);
  if (has.some((l) => sameLabel(l, names.refine))) return { answer: REFINE };
  const found = askedOf(repo, n, asked);
  if (!found) { post(state, n, asked.prompt); return null; }
  const held = has.some((l) => sameLabel(l, names.needsHuman));
  const { question, reply } = found;
  const lifted = !held && Date.parse(labelTimes(repo, n, true)('unlabeled', names.needsHuman) ?? '') >= Date.parse(question.at);
  if (reply && (lifted || resumeOnReply)) return { answer: choiceIn(question.body, reply.body)?.letter === 'B' ? AS_IS : REFINE, ...replyFields(reply) };
  if (lifted) return { answer: AS_IS };
  // The question's post stopped before its label.
  if (!held) ownerLabel(repo, n, 'issue', `flow run ${state.runId} asked whether to refine this ticket before its build`);
  return null;
}

// Runs the triage step once more: ok where the ticket has its class and may go on, fail where its owner has to act on it first, pending while
// a question is open or the tracker did not answer.
export async function runTriage(runId: string, state: RunState, step: string, appBot: string | null | undefined): Promise<End | typeof STEP_PENDING> {
  const n = state.issue;
  if (n === null) return { outcome: 'ok' };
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
        appendEvent(runId, { event: 'question.answered', questionId: TRIAGE_QUESTION, ...given });
        ({ answer } = given);
      }
      if (answer === REFINE) addLabel(home, n, 'issue', names.refine);
      if (trackerOf(repo).read(repo, n, false).labels.some((l) => sameLabel(l.name, names.needsHuman))) try { ownerLift(repo, n, 'issue'); } catch (e) { log(`${repo}#${n}: ${names.needsHuman} not removed after the answer: ${message(e)}`, 'warn'); }
      return { outcome: 'ok' };
    }
    let found = foundOf(state);
    if (!found) {
      // A class someone set since the run started needs no model.
      if (labelRisk(trackerOf(home).read(home, n, false).labels.map((l) => l.name), [names.risk]) !== null) return { outcome: 'ok' };
      const text = ticketText(state, n, cfg, appBot);
      found = text === null ? { problem: UNTRUSTED } : await ask(state, text);
      recordJson(runId, 'triage.json', TRIAGE, step, found);
    }
    if ('problem' in found) return { outcome: 'fail', output: found.problem };
    // Before the question is in the journal, after which this step only waits for its answer.
    setRisk(home, n, found.risk);
    if (found.enough) return { outcome: 'ok' };
    if (state.tracker !== null) return { outcome: 'fail', output: 'the ticket is too thin to build from' };
    const level = levelAt(askOf(repo, 'questions'), found.risk);
    if (level === 'always') {
      const prompt = promptOf(found);
      appendEvent(runId, { event: 'question.asked', questionId: TRIAGE_QUESTION, prompt, options: [REFINE, AS_IS], step });
      post(state, n, prompt);
      return STEP_PENDING;
    }
    addLabel(home, n, 'issue', names.refine);
    const points = openPoints(found);
    defaulted({ repo, n, kind: 'thin ticket', ask: level, risk: found.risk, reason: 'its text leaves open what a worker needs to build it' }, () => trackerOf(repo).comment(repo, n, agentPost(`CedarLoom refines this ticket before it builds it: by \`needsHuman\` ${level} it takes that default in place of asking you. ${points}`)));
    return { outcome: 'ok' };
  } catch (e) {
    log(`${repo} flow run ${runId} step ${step}: tried again next poll: ${message(e)}`, 'warn');
    return STEP_PENDING;
  }
}

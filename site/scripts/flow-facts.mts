// The data of the flow picker (src/components/FlowPicker.tsx), read when the site builds from what the watcher itself runs: the shipped flow
// definitions, compiled per risk level with the default gates, and the rows of each autonomy level. Only the words are written here, by
// flow and step: a shipped flow or step without them fails the build.
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {type Action, mergedRow} from '../../packages/config/src/action-rows.mts';
import {type Actor, actorOf, BUILTIN_TEMPLATES, FLOW, type FlowStep, type FlowTemplate, validateFlowTemplate} from '../../packages/config/src/flow.mts';
import {compileFlow} from '../../packages/flow/src/flow-plan.mts';
import {AUTONOMY, type Autonomy, type Risk, RISKS} from '../../packages/shared/src/ranks.mts';

/** One row at one choice. actor: null where nobody acts: a step the risk leaves out, or an event the flow does not have. */
export type View = {actor: Actor | null; says: string[]; asks?: true; sometimes?: true; together?: true};
/** A step, or an event beside the steps. at: the index in views of each choice, the levels of the first risk first. */
export type Row = {name: string; views: View[]; at: number[]};
/** runs: the flows whose steps a run follows, itself, or a chain's flows in order. changes: what each risk level changes. */
export type Flow = {id: string; name: string; about: string; runs: string[]; changes: string[]; events: Row[]};
export type FlowFacts = {default: string; risks: string[]; levels: string[]; covers: boolean[][]; flows: Flow[]; steps: Record<string, Row[]>};

type At = {risk: Risk; level: Autonomy; covers: boolean};
type Chain = {id: string; name: string; chain: string[]};

const FLOWS = fileURLToPath(new URL('../../plugins/cedarloom/skills/workflow/assets/flows/', import.meta.url));
const read = (suffix: string) => readdirSync(FLOWS).filter((file) => file.endsWith(suffix)).map((file): unknown => JSON.parse(readFileSync(join(FLOWS, file), 'utf8')));
const short = (id: string) => id.replace('builtin/', '');
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const listed = (names: string[]) => new Intl.ListFormat('en-GB').format(names);
const CHOICES = RISKS.flatMap((risk) => AUTONOMY.map((level) => ({risk, level})));

// Whether a level decides an action at a risk without the human.
const decides = (level: Autonomy, action: Action, risk: Risk) => mergedRow(level, {}, [], action)[risk] !== 'ask';

const ABOUT: Record<string, string> = {
  implement: 'One agent builds a ready ticket by the rules of the repository. No agent reviews it.',
  'implement-review': 'One agent builds a ready ticket, and a fresh agent reviews the change before the merge.',
  shape: 'An agent plans a ticket, and files it once the human approves it.',
  refine: 'An agent makes the text of a ticket clearer. It builds nothing.',
  'fix-pull-request': 'For a trigger you add: one agent fixes what blocks a pull request.',
  triage: 'Gives each open ticket the risk or priority label it lacks. It starts no work.',
  analyze: 'Looks for the causes of the failures of the last 7 days. It changes nothing.',
  maintain: 'Audits the repository. It changes nothing.',
  backlog: 'Goes through the open tickets. It changes nothing.',
  full: 'Two runs in a chain: Shape, then Implement with review on the ticket it filed.',
};

type Words = {name: string; waits: string | ((at: At) => string); when?: string | ((at: At) => string | undefined); more?: (at: At) => string | undefined};
const MERGE: Words = {
  name: 'Merge',
  waits: ({covers}) => (covers ? 'Waits for green checks, then merges.' : 'Waits for the human, who merges the pull request.'),
  // The hold of a default an agent took, which holds where a question at high risk still asks (packages/watcher/src/watch.mts).
  more: ({level, covers}) => (covers && !decides(level, 'questions', 'high') ? 'Where an agent took a default, first waits 2 hours, so the human can object.' : undefined),
};
const CHECKS: Words = {name: 'Checks', waits: 'Waits for the checks of the pull request.'};
const REFINE: Words = {name: 'Refine', waits: 'Waits for the ticket, then drafts a clearer text.', when: 'Runs only where the ticket has the refine label.'};
const WRITE: Words = {name: 'Write the ticket', waits: 'Waits for the draft, then writes it to the ticket.', when: 'Runs only after Refine.'};
const before = (risk: Risk) => (risk === 'low' || risk === 'medium' ? 'behavior check' : 'stale check');
const WORDS: Record<string, Record<string, Words>> = {
  implement: {
    triage: {
      name: 'Triage',
      when: 'Runs only where the ticket has no risk label.',
      waits: 'Waits for a ready ticket, then sets the label.',
      more: ({covers}) => (covers ? 'A ticket too thin to build is refined first.' : 'If the ticket is too thin to build, waits for the answer of the human.'),
    },
    refine: REFINE,
    write: WRITE,
    build: {name: 'Build', waits: 'Waits for the ticket, then builds the change.'},
    rebuild: {name: 'Rebuild', when: 'Runs only where a build on a lower model changed critical files.', waits: 'Waits for that build, then corrects it on the critical model.'},
    checks: CHECKS,
    merge: MERGE,
  },
  'implement-review': {
    ready: {name: 'Ready check', waits: 'Waits for a ready ticket, then checks that it is ready to build.'},
    classify: {name: 'Classify', waits: 'Waits for the ready check, then settles the risk level.'},
    spec: {name: 'Spec', waits: 'Waits for the risk level, then writes down what must hold.'},
    build: {name: 'Build', waits: ({risk}) => `Waits for the ${FLOW.gates[risk].spec ? 'spec' : 'risk level'}, then builds the change.`},
    stale: {name: 'Stale check', waits: 'Waits for the build, then checks that the task is not done elsewhere.'},
    behavior: {name: 'Behavior check', waits: 'Waits for the stale check. A change of plain docs text that nothing reads skips the review.'},
    review: {
      name: 'Code review',
      when: ({risk}) => (before(risk) === 'behavior check' ? 'Skipped for a change of plain docs text that nothing reads.' : undefined),
      waits: ({risk}) => `Waits for the ${before(risk)}, then reviews the change.`,
    },
    security: {name: 'Security review', waits: 'Waits for the stale check, then looks for security holes.'},
    fix: {name: 'Fix', when: 'Runs only after findings.', waits: ({risk}) => `Waits for the findings, then fixes them, in ${FLOW.gates[risk].fixRounds === 1 ? '1 round' : `up to ${FLOW.gates[risk].fixRounds} rounds`}.`},
    recheck: {
      name: 'Recheck',
      when: ({risk}) => (FLOW.gates[risk].recheck === 'always' ? 'Runs after every fix.' : 'Runs only where a Blocking finding was fixed or a finding was rejected.'),
      waits: 'Waits for the fix, then reviews it.',
    },
    gate: CHECKS,
    merge: MERGE,
  },
  shape: {
    plan: {name: 'Plan', waits: 'Waits for a request, then plans the ticket.'},
    refine: {name: 'Refine', waits: 'Waits for the plan, then drafts a clearer text.'},
    split: {name: 'Split', waits: 'Waits for the draft, then splits it where it is too large.'},
    ready: {name: 'Draft check', waits: 'Waits for the parts, then checks that each is ready to build.'},
    approve: {name: 'Approve', waits: 'Waits for the human, who approves the ticket, at every autonomy level.'},
    file: {name: 'File', waits: 'Waits for the approval, then files the ticket.'},
  },
  refine: {refine: REFINE, write: WRITE},
  'fix-pull-request': {fix: {name: 'Fix', waits: 'Waits for a blocked pull request, then fixes what blocks it.'}, checks: CHECKS},
  triage: {triage: {name: 'Triage', waits: 'Waits for open tickets without a label, then sets it. Lists a ticket that is too thin.'}},
  analyze: {
    collect: {name: 'Collect', waits: 'Waits for its start, then collects the logs and measures.'},
    analyze: {name: 'Analyze', waits: 'Waits for the data, then drafts up to 3 tickets for the human to plan.'},
  },
  maintain: {audit: {name: 'Audit', waits: 'Waits for its start, then audits the repository. The human accepts the items of its plan.'}},
  backlog: {groom: {name: 'Groom', waits: 'Waits for its start, then goes through the backlog. The human accepts the items of its plan.'}},
};

const words = (flow: string, step: string): Words => {
  const own = WORDS[flow]?.[step];
  if (!own) throw new Error(`site/scripts/flow-facts.mts: the step ${step} of the shipped flow ${flow} has no words in WORDS`);
  return own;
};

// The view of every choice, each distinct one kept once.
function rowOf(name: string, view: (at: At) => View): Row {
  const seen: string[] = [];
  const at = CHOICES.map(({risk, level}) => {
    const text = JSON.stringify(view({risk, level, covers: decides(level, 'questions', risk)}));
    if (!seen.includes(text)) seen.push(text);
    return seen.indexOf(text);
  });
  return {name, views: seen.map((text) => JSON.parse(text) as View), at};
}

// The steps of a graph in their order, those of a parallel step's branches in its place, without the ends. beside: the other branches' steps.
type Placed = {step: FlowStep; beside: string[]};
const placed = (steps: readonly FlowStep[]): Placed[] =>
  steps.flatMap((step) => {
    if (step.kind === 'end') return [];
    if (step.kind !== 'parallel') return [{step, beside: []}];
    const branches = step.branches.map((branch) => placed(branch.steps).map((p) => p.step));
    return branches.flatMap((own) => own.map((s) => ({step: s, beside: branches.filter((b) => b !== own).flat().map((o) => o.id)})));
  });

function stepsOf(template: FlowTemplate): Row[] {
  const flow = short(template.id);
  const plans = new Map(RISKS.map((risk) => [risk, new Map(placed(compileFlow(template, FLOW, risk).steps).map((p) => [p.step.id, p.beside]))]));
  const parallel = new Set(placed(template.steps).filter((p) => p.beside.length).map((p) => p.step.id));
  return placed(template.steps).map(({step}) => {
    const {name, waits, when, more} = words(flow, step.id);
    const say = (text: Words['when'] | Words['more'], at: At) => (typeof text === 'function' ? text(at) : text);
    return rowOf(name, (at) => {
      const beside = plans.get(at.risk)!.get(step.id);
      if (!beside) return {actor: null, says: [`Runs only at ${listed(RISKS.filter((risk) => plans.get(risk)!.has(step.id)))} risk.`]};
      const actor = actorOf(step, decides(at.level, 'merge', at.risk));
      const condition = say(when, at), extra = say(more, at);
      // A worker's step of a ticket's run, outside parallel branches, may ask (packages/watcher/src/runs/briefs.mts topLevel), and so may the triage of a ticket.
      const mayAsk = BUILTIN_TEMPLATES.includes(template.id) && !parallel.has(step.id) && (actor === 'agent' || actor === 'reviewer' || (step.kind === 'script' && step.script === 'triage'));
      return {
        actor,
        says: [condition, say(waits, at), extra, beside.length ? `Runs at the same time as the ${listed(beside.map((id) => words(flow, id).name.toLowerCase()))}.` : undefined].filter((text) => text !== undefined),
        ...(mayAsk && !at.covers ? {asks: true} : {}),
        ...(condition === undefined ? {} : {sometimes: true}),
        ...(beside.length ? {together: true} : {}),
      };
    });
  });
}

// What comes up beside the steps, the same four rows in every flow. ticket: whether its run belongs to a ticket, so it can ask and hand
// over; retries: whether the ready label starts it, the one start the watcher retries (packages/watcher/src/runs/ended.mts).
function eventsOf(id: string, {ticket, retries, merges}: {ticket: boolean; retries: boolean; merges: boolean}): Row[] {
  const nobody = (text: string) => (): View => ({actor: null, says: [text]});
  const all = ({level}: At) => decides(level, 'questions', 'critical');
  return [
    rowOf('The ticket is unclear', !ticket ? nobody('This flow asks no question.') : (at) => (at.covers
      ? {actor: 'agent', says: [`Takes a default that is easy to undo${decides(at.level, 'questions', 'high') ? ', also for a product choice' : ''}, and writes it down.`, all(at) ? 'Asks only for what the human alone can do.' : 'A question on security, data, money, publishing, access or a gate still goes to the human.']}
      : {actor: 'human', says: ['Answers the question. The step waits for the answer.']})),
    rowOf('A worker fails before a pull request', !retries ? nobody('There is no retry: the run fails.') : (at) => (at.covers
      ? {actor: 'watcher', says: ['Retries once.', all(at) ? 'After a second failure the ticket stays open.' : 'After a second failure the human gets it.']}
      : {actor: 'human', says: ['Gets the ticket.']})),
    rowOf('The run fails or escalates', (at) => {
      if (!ticket) return {actor: 'watcher', says: [id === 'fix-pull-request' ? 'Says so on the ticket, where there is one.' : 'Logs it. Nobody is asked.']};
      return all(at) ? {actor: 'watcher', says: ['Leaves it open, with a comment.']} : {actor: 'human', says: ['Gets it, with the label cl:needs-human.']};
    }),
    rowOf('The change is sensitive', !merges ? nobody('This flow merges nothing.') : ({level}) => (decides(level, 'sensitivePaths', 'critical')
      ? {actor: 'watcher', says: ['Merges it too, except for the built-in protected paths.']}
      : {actor: 'human', says: ['Decides on sensitive paths, weakened tests, gate changes and a high merge grade.']})),
  ];
}

export function flowFacts(): FlowFacts {
  const templates = read('.flow.json').map((raw) => validateFlowTemplate(raw, {layer: 'builtin'}));
  const byId = new Map(templates.map((template) => [template.id, template]));
  const steps = Object.fromEntries(templates.map((template) => [short(template.id), stepsOf(template)]));
  const flow = (id: string, name: string, runs: string[], retries: boolean): Flow => {
    const about = ABOUT[short(id)];
    if (!about) throw new Error(`site/scripts/flow-facts.mts: the shipped flow ${id} has no sentence in ABOUT`);
    const events = eventsOf(short(id), {ticket: runs.every((run) => BUILTIN_TEMPLATES.includes(run)), retries, merges: runs.some((run) => byId.get(run)!.steps.some((s) => s.kind === 'gate' && s.gateKind === 'merged'))});
    const rows = runs.flatMap((run) => steps[short(run)]!);
    // The comparison pairs the rows of two flows by name.
    const names = [...rows, ...events].map((row) => row.name), twice = names.find((n, i) => names.indexOf(n) !== i);
    if (twice) throw new Error(`site/scripts/flow-facts.mts: two rows of the flow ${id} are named ${twice}`);
    const fixes = runs.some((run) => byId.get(run)!.steps.some((s) => s.kind !== 'end' && s.role === 'fix'));
    const left = RISKS.map((_, r) => rows.filter((row) => row.views[row.at[r * AUTONOMY.length]!]!.actor === null).map((row) => row.name.toLowerCase()));
    const changes = RISKS.map((risk, r) => {
      if (left.every((list) => !list.length)) return [...rows, ...events].every((row) => row.views.length === 1) ? 'Neither the risk level nor the autonomy level changes this flow.' : 'The risk level changes no step of this flow.';
      const rounds = FLOW.gates[risk].fixRounds;
      return `${capital(risk)} risk leaves out the ${listed(left[r]!)}${fixes ? `, and allows ${rounds} fix ${rounds === 1 ? 'round' : 'rounds'}` : ''}.`;
    });
    return {id: short(id), name, about, runs: runs.map(short), changes, events};
  };
  const flows = [
    ...templates.map((t) => flow(t.id, t.name, [t.id], BUILTIN_TEMPLATES.includes(t.id) && t.steps.some((s) => s.kind !== 'end' && s.role === 'build'))),
    ...(read('.chain.json') as Chain[]).map((chain) => flow(chain.id, chain.name, chain.chain, false)),
  ];
  // The default flow first, then those that work on a ticket, then the others.
  const place = ({id}: Flow) => Object.keys(ABOUT).indexOf(id);
  return {
    default: short(FLOW.default),
    risks: [...RISKS],
    levels: [...AUTONOMY],
    covers: RISKS.map((risk) => AUTONOMY.map((level) => decides(level, 'questions', risk) && decides(level, 'merge', risk))),
    flows: flows.sort((a, b) => place(a) - place(b)),
    steps,
  };
}

// What CedarLoom does alone with a ready ticket of one repository, per risk class, from the settings in force: cedarloom project prints it, and
// the app reads it from its JSON. Each cell names the setting behind it.
import { levelOf } from '@cedarloom/config/action-rows';
import { gatesByRisk } from '@cedarloom/config/gates';
import { mayReview } from '@cedarloom/config/review-choice';
import { inActiveHours, triggerState } from '@cedarloom/config/triggers';
import { runs } from '@cedarloom/hosts/registry';
import { type Risk, RISKS } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import type { Resolved } from './plugin.mts';
import { startOrder } from './starts.mts';

// Who does a step: an agent's model, a command reviewer (agent null), or nobody (model null). key: the setting behind it.
type Who = { agent: string | null; model: string | null; key: string };
export type Acts = {
  // What holds a ready ticket back: the work mode, the trigger implement off or outside its hours, or what held one at the last poll.
  holds: { code: 'mode' | 'off' | 'hours' | 'held'; value: string; key: string | null }[];
  // review.varies: a rule by paths or labels, or a flow of one's own, may decide otherwise for a ticket.
  rows: { risk: Risk; start: { auto: boolean; key: string }; build: Who; review: Who & { varies: boolean }; merge: { auto: boolean; key: string } }[];
};

const LIMITS = /maxOpenPullRequests|maxTokensPerWeek|maxWorkers|maxNeedsOwner/;
// The steps of the shipped flows from which a run still builds.
// shortcut: a rule's step into a flow of one's own counts as building; load the template once such a rule should show as skipping it.
const UP_TO_BUILD = new Set(['ready', 'classify', 'spec', 'triage', 'refine', 'write', 'build', 'rebuild']);

// The flow a ready ticket of repo at risk follows before its paths and labels are known (pickFlow of the watcher's runs/plan.mts), and whether
// a rule by those could change whether it is reviewed.
function flowOf(repo: string, cfg: Resolved, setFlow: string | null, risk: Risk) {
  if (setFlow !== null) return { id: setFlow, key: 'flow.triggers.implement.flow', varies: false, step: undefined };
  const rules = cfg.flow.select.filter(({ when }) => (when.risk?.includes(risk) ?? true) && (when.repo?.some((r) => sameRepo(r, repo)) ?? true));
  const sure = rules.findIndex(({ when }) => !when.paths && !when.labels);
  const id = rules[sure]?.template ?? cfg.flow.default;
  const varies = rules.slice(0, sure < 0 ? rules.length : sure).some(({ template }) => mayReview(template) !== mayReview(id));
  return { id, key: sure < 0 ? 'flow.default' : 'flow.select', varies, step: rules[sure]?.step };
}

export function whoActs(repo: string, cfg: Resolved): Acts {
  const mode = cfg.workMode ?? 'fix';
  const implement = triggerState(cfg as Resolved & { sources: Parameters<typeof triggerState>[0]['sources'] }, 'implement');
  const auto = implement.on;
  const spec = cfg.flow.triggers['implement']!;
  const holds: Acts['holds'] = [];
  if (mode !== 'build') holds.push({ code: 'mode', value: mode, key: 'workMode' });
  else if (!auto) holds.push({ code: 'off', value: implement.onLayer, key: 'flow.triggers.implement.enabled' });
  else {
    if (!inActiveHours(spec, new Date())) holds.push({ code: 'hours', value: spec.activeHours ?? '', key: 'flow.triggers.implement.activeHours' });
    // shortcut: a limit shows once it held a ready ticket in the last poll's start order; one that stops the read of ready tickets itself does not.
    const held = startOrder().flatMap((r) => (r.class === 'ready' && sameRepo(r.repo, repo) && r.held !== null ? [r.held] : []));
    for (const value of new Set(held)) holds.push({ code: 'held', value, key: LIMITS.exec(value)?.[0] ?? null });
  }
  // watch and off write nothing, so nothing merges by itself.
  const writes = mode === 'fix' || mode === 'build';
  const gates = gatesByRisk(cfg.flow.gates);
  const rows = RISKS.map((risk) => {
    const role = cfg.models.levels.build[risk];
    const builder = role.candidates.find((c) => runs(c.agent, cfg.workerPermissionMode));
    // A grade of open models holds no candidate until a route is picked.
    const agent = builder?.agent ?? (!role.candidates.length && role.grade ? cfg.agents[0] ?? null : null);
    const flow = flowOf(repo, cfg, implement.setFlow, risk);
    const skipped = flow.step !== undefined && flow.id.startsWith('builtin/') && !UP_TO_BUILD.has(flow.step);
    const build = skipped ? { agent: null, model: null, key: flow.key } : { agent, model: builder?.model ?? (role.candidates.length ? null : role.grade ?? null), key: 'models.build' };
    const gated = gates[risk].review > 0;
    const reviews = gated && mayReview(flow.id);
    // The first that runs from the builder's session (pickReviewer of the config's role-picks.mts).
    const reviewer = reviews ? cfg.models.levels.review[risk].flatMap((r): { agent: string | null; model: string }[] => {
      if ('command' in r) return [{ agent: null, model: r.command }];
      // A grade prefers the builder's agent; a candidate list keeps its order.
      const own = r.grade === undefined ? undefined : r.candidates.find((c) => c.agent === agent);
      const found = own ?? r.candidates.find((c) => r.grade !== undefined || c.agent === agent || c.run);
      return found ? [{ agent: found.agent, model: found.model }] : r.grade ? [{ agent, model: r.grade }] : [];
    })[0] : undefined;
    const review = {
      agent: reviewer?.agent ?? null, model: reviewer?.model ?? null,
      key: reviews ? 'models.review' : gated || !mayReview(flow.id) ? flow.key : 'flow.gates.review',
      varies: gated && (flow.varies || (mayReview(flow.id) && !flow.id.startsWith('builtin/'))),
    };
    const merge = { auto: writes && cfg.answers.merge[risk] !== 'ask', key: !writes ? 'workMode' : levelOf(cfg.answers.merge) === cfg.autonomy.level ? 'autonomy.level' : 'autonomy.actions' };
    return { risk, start: { auto, key: auto || mode !== 'build' ? 'workMode' : 'flow.triggers.implement.enabled' }, build, review, merge };
  });
  return { holds, rows };
}

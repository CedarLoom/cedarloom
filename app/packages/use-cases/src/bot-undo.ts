import { confirmed, type HomeOutcome, type HomeRequest, inHome, stopped } from './bot-home-run.ts';
import { planUndo, undo } from './undo.ts';

/**
 * bots undo: undoes a run of the agent home as a run of its own; an undo that stops part way is finished by running it
 * again. It refuses where a file the run wrote changed since, and asks the second confirmation where the undo loosens
 * the home's permissions.
 */
export const undoBot = (request: HomeRequest & { run: string }): HomeOutcome =>
  inHome(request, ({ home, store }) => {
    const target = { root: request.account, kind: { agentHome: request.name }, run: request.run };
    const planned = planUndo(store, target);
    if (planned.plan === null) return stopped(planned.refusal, planned.findings);
    const { plan, findings } = planned;
    return confirmed(request, home, { action: 'undo', snapshot: null, plan, findings }, () =>
      undo(store, { ...target, planHash: plan.planHash }, request.at),
    );
  });

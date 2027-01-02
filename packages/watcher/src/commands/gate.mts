// The subcommand gate: the owner's answer at a flow run's gate, or to a ticket's plan; and plan, the plan that waits.
import { parseArgs } from 'node:util';
import { appendEvent, type GateState, type RunState } from '@cedarloom/flow/journal';
import { dispatchedWorker } from '@cedarloom/providers/session/registry';
import { escaped } from '@cedarloom/shared/child';
import { sameRepo } from '@cedarloom/shared/repository';
import { bindAnswer, buildConfig, type Plan, textHash, waitingPlan, wasAsked } from '../approve-plans.mts';
import { byline } from '../byline.mts';
import { addLabel, dropLabel, key as taskKey, labelsOf, readJobs, repositoryOf, trackerOf } from '../common.mts';
import { entryOf, taskKeyOf } from '../queue.mts';
import { unsandboxed } from '../run-journal.mts';
import { openFlowRuns } from '../runs/facts.mts';
import { chainLinks } from '../select/chains.mts';
import { GATE_USAGE, PLAN_USAGE } from './usage.mts';

// `gate approve|reject <owner/repo#n|KEY-n> [--head <hash>] [--reason <text>]`: the owner resolves an open gate of a task, its issue or pull
// request, with gate.resolved bound to the gate's head; the watcher merges an approved head while it is the pull request's head. As the
// poll looks (poll.mts holder), the newest open flow run that waits on a gate (flow-runner.mts), found by its task or its pull request,
// comes first: its newest open gate, owner or spec. The owner gate the poll opens for a merge (no step of its own) must be on
// the pull request's head, which must be open. A number that names a run by its pull request and another task, by its flow run, by its
// own (a GitLab issue and merge request) is refused without --head, which then picks the gate. It refuses a task with no open gate, a pull request whose head has no open gate (its gate is on an older head), a --head that is not the gate's, and a worker
// that ran outside a sandbox, listed or left after the run started (run-journal.mts unsandboxed): such a worker could write
// the run journal, so an approval would not be the owner's alone. A flow run with an owner or spec
// gate fails at its first gate once a worker ran without a sandbox since it started (runs/trust.mts). A task no open gate holds is answered as a
// plan that waits (answerPlan).
export function gateCommand(args: string[]) {
  const usage = new Error(`usage: cedarloom.mts ${GATE_USAGE}`);
  const [verb = '', target = '', ...rest] = args;
  const entry = entryOf(target), key = taskKeyOf(target);
  if (!entry || !key || (verb !== 'approve' && verb !== 'reject')) throw usage;
  let parsed;
  try { parsed = parseArgs({ args: rest, options: { head: { type: 'string' }, reason: { type: 'string' } } }); } catch { throw usage; }
  const { head, reason } = parsed.values;
  const asked = head?.toLowerCase();
  if (asked !== undefined && !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(asked)) throw new Error(`${target}: --head takes a full commit hash, or a plan's text hash, not ${escaped(asked)}`);
  const jobs = readJobs().jobs;
  const decision = verb === 'approve' ? 'approved' : 'rejected';
  const openGates = (r: RunState) => Object.values(r.gates).filter((g) => g.status === 'open');
  const headed = (r: RunState) => asked !== undefined && openGates(r).some((g) => g.headSha === asked);
  const runs = openFlowRuns();
  const byTask = runs.find((r) => r.taskKeys.includes(key));
  const byPr = runs.find((r) => r !== byTask && sameRepo(r.repo, entry.tracker) && r.pr === entry.n);
  let flow = byTask && openGates(byTask).length ? byTask : undefined;
  if (byPr && openGates(byPr).length) {
    // On GitLab an issue and a merge request can share a number: where the number also names another task, by its flow run, the run
    // of the merge request is taken only where --head names its gate alone; else --head names the other task's gate.
    const ambiguous = new Error(`${target}: names the flow run ${byPr.runId} by its pull request number and another task by its own: pass --head with the head of the gate to resolve`);
    if (byTask === undefined) flow = byPr;
    else if (asked === undefined || (headed(byPr) && flow && headed(flow))) throw ambiguous;
    else if (headed(byPr)) flow = byPr;
  }
  if (!flow) return answerPlan(target, entry, decision, asked, reason);
  const outside = unsandboxed(jobs, flow.startedAt ?? '');
  if (outside) throw new Error(`${target}: ${outside}, so its run journal is not yours alone`);
  let open = openGates(flow).at(-1)!;
  // The poll's owner gate, which no step opened, is bound to the pull request's head.
  const polled = (g: GateState) => g.kind === 'owner' && g.step === undefined;
  if (flow.pr !== null && polled(open)) {
    const repo = flow.repo ?? entry.tracker;
    const pr = repositoryOf(repo).pullRequest(repo, flow.pr);
    if (pr.state !== 'OPEN') throw new Error(`${target}: pull request #${flow.pr} is ${pr.state.toLowerCase()}`);
    const onHead = openGates(flow).findLast((g) => polled(g) && g.headSha === pr.headRefOid);
    if (!onHead) throw new Error(`${target}: its gate is on ${open.headSha}, an older head than ${pr.headRefOid}`);
    open = onHead;
  }
  if (asked !== undefined && asked !== open.headSha) throw new Error(`${target}: --head ${asked} is not the head of its gate, ${open.headSha}`);
  appendEvent(flow.runId, { event: 'gate.resolved', gateId: open.gateId, decision, actor: 'owner', authenticated: true, headSha: open.headSha, ...(reason === undefined ? {} : { reason }), ...byline(flow.repo) });
  return { task: target, ...(flow.pr === null ? {} : { pr: flow.pr }), run: flow.runId, gate: open.gateId, head: open.headSha, decision };
}

type Entry = { tracker: string; n: number };
// The plan of a ticket that waits for the owner's answer, with its title, text and page as they are now, or why none does.
function readPlan({ tracker, n }: Entry): (Plan & { title: string; text: string; url: string }) | string {
  if (!wasAsked(tracker, n)) return 'its owner was not asked to accept its text';
  const item = trackerOf(tracker).read(tracker, n);
  const plan = item.pullRequest || item.state !== 'OPEN' ? 'it is no open issue' : waitingPlan(tracker, item, buildConfig(tracker), chainLinks(tracker).get(taskKey(tracker, n)));
  return typeof plan === 'string' ? plan : { title: item.title, text: item.body, url: item.url, ...plan };
}
// `plan <owner/repo#n|KEY-n>`: that plan for cedarloom todo; null where none waits.
export function planCommand(target: string) {
  const entry = entryOf(target);
  if (!entry) throw new Error(`usage: cedarloom.mts ${PLAN_USAGE}`);
  const plan = readPlan(entry);
  return typeof plan === 'string' ? null : plan;
}
// The owner's answer to the plan of a ticket, never a worker's: approved adds the planAccepted label for the text whose hash is head, rejected
// posts reason as the owner's comment and adds the refine label.
function answerPlan(target: string, { tracker, n }: Entry, decision: 'approved' | 'rejected', head: string | undefined, reason: string | undefined) {
  const refuse = (why: string) => new Error(`${target}: ${why}`);
  if (process.env['CEDARLOOM_WORKER'] || dispatchedWorker(process.env)) throw refuse("no open gate, and no answer to a plan: this session is a worker, and the answer is the owner's");
  const plan = readPlan({ tracker, n });
  if (typeof plan === 'string') throw refuse(`no open gate and no plan that waits: ${plan}`);
  const { planAccepted, refine } = labelsOf(tracker);
  const other = () => refuse(`its text is not the one with the hash ${head}: read it again`);
  if (head !== undefined && head !== plan.textHash) throw other();
  if (decision === 'rejected') {
    if (!reason?.trim()) throw refuse('to reject a plan, say what to change with --reason');
    trackerOf(tracker).comment(tracker, n, reason.trim());
    addLabel(tracker, n, 'issue', refine);
  } else {
    if (head === undefined) throw refuse('to approve a plan, name the text you read with --head, its textHash in `cedarloom todo --json`');
    // The watcher may ask about an edited text before the label comes on: bound to head, the label counts for no other text, also where it
    // cannot be taken off again.
    bindAnswer(tracker, n, head);
    let same = false;
    try {
      addLabel(tracker, n, 'issue', planAccepted);
      same = textHash(trackerOf(tracker).read(tracker, n)) === head;
    } finally { if (!same) dropLabel(tracker, n, 'issue', planAccepted); }
    bindAnswer(tracker, n, undefined);
    if (!same) throw other();
  }
  return { task: target, head: plan.textHash, decision };
}

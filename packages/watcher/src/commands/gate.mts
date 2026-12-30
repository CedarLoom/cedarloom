// The subcommand gate: the owner's answer at a flow run's gate.
import { parseArgs } from 'node:util';
import { appendEvent, type GateState, type RunState } from '@cedarloom/flow/journal';
import { escaped } from '@cedarloom/shared/child';
import { sameRepo } from '@cedarloom/shared/repository';
import { byline } from '../byline.mts';
import { readJobs, repositoryOf } from '../common.mts';
import { entryOf, taskKeyOf } from '../queue.mts';
import { unsandboxed } from '../run-journal.mts';
import { openFlowRuns } from '../runs/facts.mts';
import { GATE_USAGE } from './usage.mts';

// `gate approve|reject <owner/repo#n|KEY-n> [--head <sha>] [--reason <text>]`: the owner resolves an open gate of a task, its issue or pull
// request, with gate.resolved bound to the gate's head; the watcher merges an approved head while it is the pull request's head. As the
// poll looks (poll.mts holder), the newest open flow run that waits on a gate (flow-runner.mts), found by its task or its pull request,
// comes first: its newest open gate, owner or spec. The owner gate the poll opens for a merge (no step of its own) must be on
// the pull request's head, which must be open. A number that names a run by its pull request and another task, by its flow run, by its
// own (a GitLab issue and merge request) is refused without --head, which then picks the gate. It refuses a task with no open gate, a pull request whose head has no open gate (its gate is on an older head), a --head that is not the gate's, and a worker
// that ran outside a sandbox, listed or left after the run started (run-journal.mts unsandboxed): such a worker could write
// the run journal, so an approval would not be the owner's alone. A flow run with an owner or spec
// gate fails at its first gate once a worker ran without a sandbox since it started (runs/trust.mts).
export function gateCommand(args: string[]) {
  const usage = new Error(`usage: cedarloom.mts ${GATE_USAGE}`);
  const [verb = '', target = '', ...rest] = args;
  const entry = entryOf(target), key = taskKeyOf(target);
  if (!entry || !key || (verb !== 'approve' && verb !== 'reject')) throw usage;
  let parsed;
  try { parsed = parseArgs({ args: rest, options: { head: { type: 'string' }, reason: { type: 'string' } } }); } catch { throw usage; }
  const { head, reason } = parsed.values;
  const asked = head?.toLowerCase();
  if (asked !== undefined && !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(asked)) throw new Error(`${target}: --head takes a full commit hash, not ${escaped(asked)}`);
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
  if (!flow) throw new Error(`${target}: no open gate`);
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

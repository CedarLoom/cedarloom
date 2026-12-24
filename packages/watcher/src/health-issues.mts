// The health notices that become issues (docs/monitor.md#health-notices), without I/O: which health checks file an issue in the repository
// the trigger analyze is on in, which issue each updates and which are not filed. Only a warned or failed check that names a fix files one, so an issue
// holds nothing but the check's own fields.
import { agentPost, byAgent } from '@cedarloom/shared/thread';
import { type Check, healthSlug } from '@cedarloom/shared/health-check';
import { publicProblem } from './plan.mts';

// An issue of that repository as the plan reads it; closedAt null while open.
type Filed = { number: number; title: string; body: string; closedAt: string | null };

// The title is the check's id, which marks the issue as the check's for the next run.
const healthTitle = (check: Pick<Check, 'id'>) => `health: ${check.id}`;

// The first line says the status; it is the part an update is for. The cause line lets the weekly analysis leave the cause to the issue.
const healthBody = (c: Check) => agentPost([
  `The health check \`${c.id}\` of the ${c.area} area is ${c.status}.`,
  '',
  `- Value: ${c.value ?? 'not read'}`,
  `- Threshold: ${c.threshold ?? 'none'}`,
  `- Since: ${c.since}`,
  `- Fix: ${c.fix ?? 'none'}`,
  `- Look further: \`${c.command}\``,
  `- Mishap cause: ${healthSlug(c.id)}`,
].join('\n'));

// What a run does with the checks; issues: the watcher's own issues of that repository, open and closed, with the agent line;
// hidden: the names a public issue must not name. A check with an open issue edits it when its status changed and files nothing; one
// whose issue the owner closed after the check's status last changed files nothing either, one that went wrong again since files anew;
// a check whose text fails publicProblem is not filed.
export function healthIssues({ checks, issues, hidden }: { checks: Check[]; issues: Filed[]; hidden: string[] }): { create: { title: string; body: string }[]; edit: { number: number; body: string }[]; skipped: { id: string; why: string }[] } {
  const out = { create: [] as { title: string; body: string }[], edit: [] as { number: number; body: string }[], skipped: [] as { id: string; why: string }[] };
  for (const c of checks) {
    if ((c.status !== 'warn' && c.status !== 'fail') || c.fix === null) continue;
    const title = healthTitle(c);
    const body = healthBody(c);
    const problem = publicProblem(`${title}\n${body}`, hidden);
    if (problem) { out.skipped.push({ id: c.id, why: problem }); continue; }
    const mine = issues.filter((i) => i.title === title && byAgent(i.body));
    const open = mine.find((i) => i.closedAt === null);
    if (open) { if (open.body.split('\n')[0] !== body.split('\n')[0]) out.edit.push({ number: open.number, body }); continue; }
    if (!mine.some((i) => i.closedAt !== null && Date.parse(i.closedAt) >= Date.parse(c.since))) out.create.push({ title, body });
  }
  return out;
}

// The health notices that become issues (docs/monitor.md#health-notices), without I/O: which health checks file an issue in the analysis
// repository, which open issue each updates and which are not filed. Only a warned or failed check that names a fix files one, so an
// issue holds nothing but the check's own fields.
import { agentPost, byAgent } from '../core/thread.mts';
import type { Check } from '../monitor/health.mts';
import { publicProblem } from './plan.mts';

export type OpenIssue = { number: number; title: string; body: string };

// The title is the check's id, which marks the issue as the check's for the next run.
export const healthTitle = (check: Pick<Check, 'id'>) => `health: ${check.id}`;

export const healthBody = (c: Check) => agentPost([
  `The health check \`${c.id}\` of the ${c.area} area is ${c.status}.`,
  '',
  `- Value: ${c.value ?? 'not read'}`,
  `- Threshold: ${c.threshold ?? 'none'}`,
  `- Since: ${c.since}`,
  `- Fix: ${c.fix ?? 'none'}`,
  `- Look further: \`${c.command}\``,
].join('\n'));

// What a run does with the checks: on is monitor.issues; open: the open issues of the analysis repository the watcher filed for health
// checks (a title of healthTitle and its agent line); hidden: the names a public issue must not name. A check with an open issue edits
// it when its text changed and files nothing; a check whose text fails publicProblem is not filed.
export function healthIssues({ on, checks, open, hidden }: { on: boolean; checks: Check[]; open: OpenIssue[]; hidden: string[] }): { create: { title: string; body: string }[]; edit: { number: number; body: string }[]; skipped: { id: string; why: string }[] } {
  const out = { create: [] as { title: string; body: string }[], edit: [] as { number: number; body: string }[], skipped: [] as { id: string; why: string }[] };
  if (!on) return out;
  for (const c of checks) {
    if ((c.status !== 'warn' && c.status !== 'fail') || c.fix === null) continue;
    const title = healthTitle(c);
    const body = healthBody(c);
    const problem = publicProblem(`${title}\n${body}`, hidden);
    if (problem) { out.skipped.push({ id: c.id, why: problem }); continue; }
    const filed = open.find((i) => i.title === title && byAgent(i.body));
    if (!filed) out.create.push({ title, body });
    else if (filed.body.trim() !== body.trim()) out.edit.push({ number: filed.number, body });
  }
  return out;
}

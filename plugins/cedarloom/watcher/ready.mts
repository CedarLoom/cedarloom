// The watcher's ready issues (docs/watcher.md#ready-issues), without I/O: which issues a coordinator takes and the brief
// it gets. Issue text never reaches the brief: the coordinate skill reads each issue's trusted text itself.
import { AGENT_LINE } from '../skills/coordinate/thread.mjs';
import { PUBLIC } from './alerts.mts';
import { NEEDS_OWNER, QUESTION, SESSION } from './watch.mts';

// An open issue with the ready label, the login of whoever last added that label (from its timeline), or null when no event names one, and
// its open blocking issues (`#12`, or `owner/repo#12` in another repository).
export type ReadyIssue = { number: number; labels: { name: string }[]; labeler: string | null; blockers: string[] };

// The priority labels with their descriptions, highest first; an issue with neither comes after both.
export const PRIORITIES = [['cl:p1', 'CedarLoom priority 1: starts before cl:p2'], ['cl:p2', 'CedarLoom priority 2: starts before unlabelled ready issues']] as const;
const rank = (issue: ReadyIssue) => {
  const labels = issue.labels.map((l) => l.name.toLowerCase());
  const at = PRIORITIES.findIndex(([p]) => labels.includes(p));
  return at < 0 ? PRIORITIES.length : at;
};

// The issues a coordinator takes now, by priority and then oldest first, and why each other one waits. trusted(login): write access
// to the repository; room: the issues the worker cap, readyIssues.batch and readyIssues.maxOpenPullRequests allow now; waits: what
// an issue past the room waits for, the tightest of the three.
export function pick(issues: ReadyIssue[], { trusted, room, waits }: { trusted: (login: string) => boolean; room: number; waits: string }): { picked: number[]; skipped: { number: number; reason: string }[] } {
  const picked: number[] = [], skipped: { number: number; reason: string }[] = [];
  for (const issue of [...issues].sort((a, b) => rank(a) - rank(b) || a.number - b.number)) {
    const labels = issue.labels.map((l) => l.name.toLowerCase());
    const reason = labels.includes(SESSION) ? `a coordinator holds it (${SESSION})`
      : labels.includes(NEEDS_OWNER) ? `it waits for the owner (${NEEDS_OWNER})`
      : issue.labeler === null ? 'no label event names who marked it ready'
      : !trusted(issue.labeler) ? `marked ready by ${issue.labeler}, who has no write access`
      : issue.blockers.length ? `blocked by ${issue.blockers.join(', ')}`
      : picked.length >= room ? `it waits for ${waits}`
      : null;
    if (reason) skipped.push({ number: issue.number, reason });
    else picked.push(issue.number);
  }
  return { picked, skipped };
}

// What a repository may start now: room, the tightest of the worker room (workers), readyIssues.batch, and readyIssues.maxOpenPullRequests
// (max) less the open pull requests of the watcher's login (self) without needs-owner; waits, what an issue past room waits for.
export function limits({ workers, batch, max, prs, self }: { workers: number; batch: number; max: number; prs: { author: { login: string } | null; labels: { name: string }[] }[]; self: string }): { room: number; waits: string } {
  const open = prs.filter((pr) => pr.author?.login === self && !pr.labels.some((l) => l.name.toLowerCase() === NEEDS_OWNER)).length;
  const [room, waits] = ([[workers, 'room under the worker cap'], [batch, `the next batch (readyIssues.batch ${batch})`], [max - open, `fewer open pull requests (${open} of the watcher's open without ${NEEDS_OWNER}, readyIssues.maxOpenPullRequests ${max})`]] as const)
    .reduce((a, b) => (b[0] < a[0] ? b : a));
  return { room: Math.max(room, 0), waits };
}

// The coordinator's brief: the coordinate skill (skill: its SKILL.md) on clone for the issues, unattended. workflow: the
// workflow skill's folder, beside the loader.
export function coordinatorBrief({ repo, issues, clone, skill, workflow }: { repo: string; issues: number[]; clone: string; skill: string; workflow: string }): string {
  const list = issues.map((n) => `#${n}`).join(', ');
  return [
    `# CedarLoom coordinator: ${repo}, issues ${list}`,
    '',
    `The watcher started you for the issues of ${repo} that a person with write access marked ready: ${list}. Nobody may be watching, so work alone and end once every issue is done.`,
    '',
    `Read \`${skill}\` and follow its steps with the arguments \`${clone} ${issues.join(' ')}\`: \`<skill folder>\` is that file's folder, \`<workflow folder>\` is \`${workflow}\`. These changes win over the skill:`,
    '',
    `- Take only the issues listed. Start one worker per issue the skill lets start, without asking how many: the watcher counted them against the worker cap.`,
    '- Track without the user: check every worker\'s status about every 5 minutes, until every worker has ended or waited for an answer on two checks in a row. Wait between checks in one blocking command, such as `node -e "setTimeout(() => {}, 290000)"` with a command timeout above 5 minutes, never in a tight loop.',
    `- A worker's question with a pull request open: post it on the pull request as a comment headed \`${QUESTION}\`, each line of the question quoted with \`> \`, then add the label \`${NEEDS_OWNER}\` and remove \`${SESSION}\` from the pull request if it is still there. The watcher starts a follow-up once the owner replies.`,
    `- An issue that ends without a pull request (the skill did not start it, its worker failed or asked a question, or its worker waited for an answer on two checks in a row): one comment on the issue that says why and quotes the worker's question or reason, then the label \`${NEEDS_OWNER}\`. Start no second worker for it.`,
    `- End each comment with an empty line and \`${AGENT_LINE}\`. Never merge, push, close or edit an issue or pull request beyond the comments and labels above, and never touch \`${SESSION}\` or the ready label on an issue: the watcher does.`,
    '- Last, write `.cedarloom/result.json` in your worktree: `{"summary": "<per issue: its pull request, question or reason>", "reason": null}`. Put a reason only when you could coordinate nothing (the skill stopped at its names check, say).',
    `- ${PUBLIC}`,
  ].join('\n');
}

// The watcher's ready issues (docs/watcher.md#ready-issues), without I/O: which issues a coordinator takes and the brief
// it gets. Issue text never reaches the brief: the coordinate skill reads each issue's trusted text itself.
import { AGENT_LINE } from '../skills/coordinate/thread.mjs';
import { PUBLIC } from './alerts.mts';
import { NEEDS_OWNER, QUESTION, SESSION } from './watch.mts';

// An open issue with the ready label, the login of whoever last added that label (from its timeline), or null when no event names one,
// its open blocking issues (`#12`, or `owner/repo#12` in another repository), and the files it names (named). queued: its position in
// the owner's local queue, which needs no label: the owner put it there on this machine.
export type ReadyIssue = { number: number; labels: { name: string }[]; labeler: string | null; blockers: string[]; named: string[]; queued?: number };
// What changes files now: an open pull request (`#12`) and the files it changes.
export type Open = { by: string; files: string[] };

// The priority labels the watcher creates, with their descriptions. Any cl:p<number> ranks by its number, the lowest first.
export const PRIORITIES = [['cl:p1', 'CedarLoom priority 1: starts before cl:p2'], ['cl:p2', 'CedarLoom priority 2, as an unlabelled issue: starts before cl:p3'], ['cl:p3', 'CedarLoom priority 3: starts after unlabelled ready issues']] as const;
// An issue's priority: the lowest number of its cl:p<number> labels, 2 without one.
const rank = (issue: ReadyIssue) => {
  const numbers = issue.labels.flatMap((l) => /^cl:p(\d{1,9})$/i.exec(l.name)?.[1] ?? []).map(Number);
  return numbers.length ? Math.min(...numbers) : 2;
};

// The paths an issue's body names: each word with a / or a file extension, without a leading ./ or / and trailing punctuation, and
// a link to a file on GitHub (`.../blob/<ref>/<path>`) as its path.
export const paths = (body: string): string[] =>
  [...new Set(body.split(/[^\w./@+-]+/).map((t) => t.replace(/^.*?\/(?:blob|tree)\/[^/]+\//, '').replace(/^\.?\/+/, '').replace(/[./]+$/, '')).filter((t) => /\/|\.\w+$/.test(t)))];

// Whether named names file: the whole path or its trailing segments, as an issue writes `watcher/cedarloom.mts` for a deeper file.
const names = (named: string[]) => (file: string) => named.some((t) => file === t || file.endsWith(`/${t}`));

// An issue's tier in the start order (order.mts): its priority, and within a priority one whose named files overlap an open pull request
// after one whose files overlap none.
export const tier = (issue: ReadyIssue, open: Open[]) => rank(issue) * 2 + Number(open.some((o) => o.files.some(names(issue.named))));

// The issues a coordinator takes now and why each other one waits. trusted(login): write access to the repository; room: the
// issues the worker cap, readyIssues.batch and readyIssues.maxOpenPullRequests allow now; waits: what an issue past the room waits
// for, the tightest of the three; hot: the repository's hotFiles; open: the open pull requests. An issue that names a hot file waits
// while an open pull request or an issue picked before it changes that file. Queued issues go first in queue order, then by tier, then
// the oldest.
export function pick(issues: ReadyIssue[], { trusted, room, waits, hot, open }: { trusted: (login: string) => boolean; room: number; waits: string; hot: string[]; open: Open[] }): { picked: number[]; skipped: { number: number; reason: string }[] } {
  const picked: number[] = [], skipped: { number: number; reason: string }[] = [];
  const holders = [...open];
  const tiers = new Map(issues.map((issue) => [issue, tier(issue, open)]));
  const queued = (i: ReadyIssue) => i.queued ?? Number.MAX_SAFE_INTEGER;
  for (const issue of [...issues].sort((a, b) => queued(a) - queued(b) || (tiers.get(a) ?? 0) - (tiers.get(b) ?? 0) || a.number - b.number)) {
    const labels = issue.labels.map((l) => l.name.toLowerCase());
    const mine = hot.filter(names(issue.named));
    const held = holders.flatMap((h) => mine.filter((f) => h.files.includes(f)).map((f) => `${h.by} changes hot file ${f}`))[0];
    const untrusted = issue.queued !== undefined ? null
      : issue.labeler === null ? 'no label event names who marked it ready'
      : !trusted(issue.labeler) ? `marked ready by ${issue.labeler}, who has no write access` : null;
    const reason = labels.includes(SESSION) ? `a coordinator holds it (${SESSION})`
      : labels.includes(NEEDS_OWNER) ? `it waits for the owner (${NEEDS_OWNER})`
      : untrusted ?? (issue.blockers.length ? `blocked by ${issue.blockers.join(', ')}` : held ?? (picked.length >= room ? `it waits for ${waits}` : null));
    if (reason) skipped.push({ number: issue.number, reason });
    else {
      picked.push(issue.number);
      holders.push({ by: `#${issue.number}`, files: mine });
    }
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
// workflow skill's folder, beside the loader; base: the default branch; hot: the repository's hotFiles; branches: the branch of each issue whose worker parked before.
export function coordinatorBrief({ repo, issues, clone, skill, workflow, base, hot, branches }: { repo: string; issues: number[]; clone: string; skill: string; workflow: string; base: string; hot: string[]; branches: Record<number, string> }): string {
  const list = issues.map((n) => `#${n}`).join(', ');
  return [
    `# CedarLoom coordinator: ${repo}, issues ${list}`,
    '',
    `The watcher started you for the issues of ${repo} that a person with write access marked ready or the owner queued: ${list}. Nobody may be watching, so work alone and end once every issue is done.`,
    '',
    `Read \`${skill}\` and follow its steps with the arguments \`${clone} ${issues.join(' ')}\`: \`<skill folder>\` is that file's folder, \`<workflow folder>\` is \`${workflow}\`. These changes win over the skill:`,
    '',
    `- Take only the issues listed. Start one worker per issue the skill lets start, without asking how many: the watcher counted them against the worker cap.`,
    ...(hot.length ? [`- End step 2 of each worker's brief with: "Before you open it, park when your diff (\`git diff --name-only origin/${base}...HEAD\`) and another open pull request (\`gh pr list -R ${repo} --state open --limit 200 --json number,files\`) both change one of these hot files: ${hot.map((f) => `\`${f}\``).join(', ')}. Then push your branch, open no pull request, list those files as \`parked\` in the result file, and end."`] : []),
    ...Object.entries(branches).map(([n, branch]) => `- Issue #${n} parked before: start its worker on the branch \`${branch}\` its parked worker pushed, without \`--base\`, and name that attempt under \`Shared context:\`.`),
    '- Track without the user: check every worker\'s status about every 5 minutes, until every worker has ended or waited for an answer on two checks in a row. Wait between checks in one blocking command, such as `node -e "setTimeout(() => {}, 290000)"` with a command timeout above 5 minutes, never in a tight loop.',
    `- A worker's question with a pull request open: post it on the pull request as a comment headed \`${QUESTION}\`, each line of the question quoted with \`> \`, then add the label \`${NEEDS_OWNER}\` and remove \`${SESSION}\` from the pull request if it is still there. The watcher starts a follow-up once the owner replies.`,
    `- A worker that parked (its result lists \`parked\` files): nothing on its issue. The watcher starts the issue again once no open pull request changes those files.`,
    `- Any other issue that ends without a pull request (the skill did not start it, its worker failed or asked a question, or its worker waited for an answer on two checks in a row): one comment on the issue that says why and quotes the worker's question or reason, then the label \`${NEEDS_OWNER}\`. Start no second worker for it.`,
    `- End each comment with an empty line and \`${AGENT_LINE}\`. Never merge, push, close or edit an issue or pull request beyond the comments and labels above, and never touch \`${SESSION}\` or the ready label on an issue: the watcher does.`,
    '- Last, write `.cedarloom/result.json` in your worktree: `{"summary": "<per issue: its pull request, question or reason>", "reason": null}`. Put a reason only when you could coordinate nothing (the skill stopped at its names check, say).',
    `- ${PUBLIC}`,
  ].join('\n');
}

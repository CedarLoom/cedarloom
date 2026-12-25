// The merge grade of a pull request the watcher would merge (docs/watcher/follow-ups.md#merge-grade): low merges, medium merges,
// within mergeHours where a window is set, high goes to the owner. The highest of the worker's merge risk lines, the risk labels of its issues, whether
// its build ran as critical work, and the revert rate of the agent that built it. Pure: the watcher
// reads the inputs, and the config loader and text.mts read its forms. A sensitive path (policy.mts OWNER_ONLY), so that no pull
// request lowers its own grade.
import { MERGE_GRADES, rankOf, type Risk } from '@cedarloom/shared/ranks';
import type { Task } from '@cedarloom/shared/task-record';

type Grade = (typeof MERGE_GRADES)[number];
const highest = (grades: Grade[]): Grade => MERGE_GRADES[Math.max(0, ...grades.map((g) => rankOf(g, MERGE_GRADES)))] ?? 'high';

// The heading of the worker's merge risk lines in a pull request body, and each line's label, the grade of each rating and the risk it
// rates, in order. Each line rates a risk, so low is safe; the rollback cost reads as a door, which a revert undoes (two-way) or not.
export const MERGE_RISK = 'Merge risk';
const RATED: Record<string, Grade> = { low: 'low', medium: 'medium', high: 'high' };
const LINES: [string, Record<string, Grade>, string][] = [
  ['Alignment', RATED, 'the risk it misses what was asked'],
  ['Impact', RATED, 'how much breaks if it is wrong'],
  ['Verification', RATED, 'the risk its checks missed a fault'],
  ['Door', { 'two-way': 'low', 'one-way': 'high' }, 'whether a revert undoes it'],
  ['Error detection', RATED, 'the risk a fault goes unnoticed'],
];
// The form of the five lines, for a text that asks for them.
export const MERGE_RISK_FORM = `five lines, in this order, each \`<label>: <rating> - <one line why>\` and each rating a risk, so low is safe: ${LINES.map(([label, ratings, rates]) => `${label}: ${Object.keys(ratings).join(' | ')} (${rates})`).join(', ')}`;

// A fence line: up to 3 spaces, then 3 or more backticks or tildes, and the rest of the line.
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HEADING = /^#{1,6}[ \t]+(.*?)[ \t#]*$/;

// The lines of a body's last Merge risk section (a heading outside code; HTML comments left out until none is left, an unclosed one
// to the end, as GitHub hides it), each trimmed and without its list marker; null without one.
// A fence closes only with its own character, at least as long, and a backtick fence opens only without a backtick after it, as
// CommonMark reads them, so no text in code hides or forms a section.
function riskSection(body: string): string[] | null {
  let text = body.replace(/\r\n?/g, '\n');
  for (let before = ''; before !== text;) { before = text; text = text.replace(/<!--[\s\S]*?(?:-->|$)/g, ''); }
  const lines = text.split('\n');
  let fence: string | null = null;
  let inside = false;
  let found = false;
  let section: string[] = [];
  for (const line of lines) {
    const [, mark, rest = ''] = FENCE.exec(line) ?? [];
    if (fence === null && mark !== undefined && !(mark[0] === '`' && rest.includes('`'))) { fence = mark; continue; }
    if (fence !== null) {
      if (mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length && /^[ \t]*$/.test(rest)) fence = null;
      continue;
    }
    const heading = HEADING.exec(line)?.[1];
    if (heading !== undefined) {
      // A later Merge risk section replaces an earlier one: the worker's comes last, below any text it quotes.
      inside = heading.trim().toLowerCase() === MERGE_RISK.toLowerCase();
      if (inside) { found = true; section = []; }
      continue;
    }
    if (inside && line.trim()) section.push(line.trim().replace(/^(?:[-*+]|\d+[.)])[ \t]+/, ''));
  }
  return found ? section : null;
}

// The merge risk lines of a body (riskSection); their grade, the highest rating; or why they do not count: no section, or not the
// five lines in order.
export function mergeRisk(body: string): { grade: Grade; lines: string[] } | { problem: string } {
  const section = riskSection(body);
  if (section === null) return { problem: `no ## ${MERGE_RISK} section` };
  if (section.length !== LINES.length) return { problem: `${MERGE_RISK}: ${section.length} lines, not ${LINES.length}` };
  const grades: Grade[] = [];
  for (const [i, [label, ratings]] of LINES.entries()) {
    const [, rating = '', why = ''] = new RegExp(`^${label}:[ \\t]*(\\S+)[ \\t]+-[ \\t]+(.*)$`).exec(section[i] ?? '') ?? [];
    const grade = Object.hasOwn(ratings, rating) ? ratings[rating] : undefined;
    if (!grade || !why.trim()) return { problem: `${MERGE_RISK} line ${i + 1}: "${section[i]?.replaceAll('"', "'")}" is not \`${label}: ${Object.keys(ratings).join(' | ')} - <one line why>\`` };
    grades.push(grade);
  }
  return { grade: highest(grades), lines: section };
}

// An issue's risk class as a grade.
const CLASS: Record<Risk, Grade> = { low: 'low', medium: 'low', high: 'medium', critical: 'high' };

// The grade of an agent's revert rate (revertRate). Below REVERT_MIN merged changes it counts nothing: one revert among a
// few would hold every pull request of the agent.
const REVERT_RATES = { medium: 0.1, high: 0.25 };
const REVERT_MIN = 5;
// The job that built a task's change: its last build or fix job, as an earlier attempt's did not merge.
export const builder = (t: Task) => t.jobs.findLast((j) => j.kind === 'build' || j.kind === 'fix');
// The merged changes of tasks whose builder ran on agent, and how many of them a commit reverted within tasks.mts REVERT_DAYS of the merge.
export function revertRate(tasks: Task[], agent: string): { agent: string; reverted: number; merged: number } {
  const merged = tasks.filter((t) => t.outcome === 'merged' && builder(t)?.agent === agent);
  return { agent, reverted: merged.filter((t) => t.reverted !== null).length, merged: merged.length };
}
const revertGrade = (r: { reverted: number; merged: number }): Grade | null => {
  if (r.merged < REVERT_MIN) return null;
  const rate = r.reverted / r.merged;
  return rate >= REVERT_RATES.high ? 'high' : rate >= REVERT_RATES.medium ? 'medium' : 'low';
};

// The inputs of a grade: the pull request's body, null where its author is not the watcher's login, whose workers write the lines (a
// bot's body can quote text from anywhere); its issues (its closing issues and its build job's issue), each by owner/repo#n with
// the class its risk labels give it, null without one, undefined where it cannot be read (deleted or moved); critical: its build ran as critical work; revert: its build agent's
// revert rate, or unread where tasks.jsonl could not be read, null without a build job of the watcher.
type Inputs = { body: string | null; issues: { ref: string; risk: Risk | null | undefined }[]; critical: boolean; revert: { agent: string; reverted: number; merged: number } | { agent: string; unread: true } | null };
export type Graded = { grade: Grade; reasons: string[]; lines: string[] };

// The grade of a pull request: the highest of its inputs' grades, with a reason for each input that is not low; lines: the worker's
// merge risk lines, else why there are none. Lines that do not count grade high: no worker rated the change.
export function grade(i: Inputs): Graded {
  const risk = i.body === null ? { problem: 'not counted on a pull request the watcher\'s login did not open' } : mergeRisk(i.body);
  const parts: [Grade, string][] = [
    'problem' in risk ? ['high', `merge risk lines: ${risk.problem}`] : [risk.grade, `merge risk lines ${risk.grade}`],
    ...i.issues.map(({ ref, risk }): [Grade, string] =>
      risk === undefined ? ['high', `${ref} cannot be read`] : risk === null ? ['low', `${ref} has no risk label`] : [CLASS[risk], `${ref} Risk ${risk}`]),
    ...(i.critical ? [['high', 'its build ran as critical work'] as [Grade, string]] : []),
    ...(i.revert && 'unread' in i.revert ? [['high', `revert rate of ${i.revert.agent} not read from tasks.jsonl`] as [Grade, string]] : []),
    ...(i.revert && !('unread' in i.revert) ? [[revertGrade(i.revert) ?? 'low', `revert rate of ${i.revert.agent} ${i.revert.reverted} of ${i.revert.merged} merged${i.revert.merged < REVERT_MIN ? `, below ${REVERT_MIN} not counted` : ''}`] as [Grade, string]] : []),
  ];
  return { grade: highest(parts.map(([g]) => g)), reasons: parts.filter(([g]) => g !== 'low').map(([, why]) => why), lines: 'problem' in risk ? [] : risk.lines };
}

// The heading of the comment a high grade posts, once per head.
export const GRADE_HIGH = 'CedarLoom merge grade high at';
export const gradeComment = (head: string, g: Graded, needsHuman: string) => [
  `${GRADE_HIGH} ${head}: ${g.reasons.join('; ')}. It gets \`${needsHuman}\` and does not merge by itself: merge it yourself once you have checked it.`,
  ...(g.lines.length ? ['', `${MERGE_RISK}:`, '', ...g.lines.map((l) => `- ${l}`)] : []),
].join('\n');

// Why a merge waits where the merge row asks at its risk: the reason of the owner gate, whose approval covers this risk and those below it,
// and with the head behind it that of the log line and owner.json.
export const mergeAsks = (risk: Risk) => `merge at ${risk} risk asks you first`;
// Whether a line of owner.json (not merged, labelled <label>: <reason>) names that alone at head, so `cedarloom merge` may take it: a later
// head is not judged while the label is on.
export const waitsForMerge = (line: string, head: string) => line.endsWith(` risk asks you first at ${head}`) && /^not merged, labelled (?:(?!: ).)+: (?:the fix of red \S+, )?merge at (?:low|medium|high|critical) risk asks you first at \S+$/.test(line);

// A daily window of the watcher machine's local time, as of mergeHours, HH:MM-HH:MM, from its start to before its end; an end before the
// start runs across midnight. Start and end differ.
export const HOURS = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;
export const HOURS_RULE = 'must be a window of time as HH:MM-HH:MM, its start and end different';
export function inHours(window: string, now: Date): boolean {
  const [, h1, m1, h2, m2] = HOURS.exec(window) ?? [];
  const from = Number(h1) * 60 + Number(m1), to = Number(h2) * 60 + Number(m2), at = now.getHours() * 60 + now.getMinutes();
  return from < to ? at >= from && at < to : at >= from || at < to;
}

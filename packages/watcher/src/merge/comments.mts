// The lines the watcher's comments on a pull request open with, which later polls read back and count (watch.mts decide).
import { FLOW } from '@cedarloom/config/flow';
import { formatQuestion, type Question, QUESTION, quote } from '@cedarloom/shared/question';
import type { Taking } from '@cedarloom/config/config';
import type { Risk } from '@cedarloom/shared/ranks';
import type { Decision, FollowUp } from '../records/pull-request.mts';

// Text quoted in a post or a brief, fenced by more backticks than any line holds, so no line ends the fence or mentions anyone.
export const fenced = (text: string) => {
  const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}text\n${text}\n${fence}`;
};
export const COUNT = /^CedarLoom follow-up \d+ of \d+\b/;
// A merge conflict alone has its own count: one follow-up per head of the default branch, as each move of it can bring a new conflict,
// and FLOW.conflictFollowUps workers in all.
export const CONFLICT = 'CedarLoom conflict follow-up at';
// A conflict follow-up names the pull request's head in its reason, and whether its checks all passed then: the base moved under a
// green head.
export const ON_HEAD = (green: boolean, head: string) => `on the ${green ? 'green ' : ''}head ${head}`;
// Only a conflict follow-up's own first reason: other reasons carry check names, which the pull request's workflows set.
const NAMED_HEAD = new RegExp(`^${CONFLICT} \\S+ [0-9a-f]{40}: a merge conflict with \\S+ on the (green )?head ([0-9a-f]{40})[.;]`);
// A head a conflict follow-up of the watcher named, whether green then, and when (ISO): its own record (restarts.json), never text on
// the pull request, which any agent posting with the watcher's login could write.
export type Restart = { head: string; green: boolean; at: string };
// How much earlier than its comment a record is dated: GitHub dates the comment, and a clock ahead of it must not leave that comment
// out of the count. decide dates the comments the same, so the two read alike.
export const RESTART_SLACK = 5 * 60_000;
// The head a count comment's body names, or null.
export function namedHead(body: string): Omit<Restart, 'at'> | null {
  const m = body.match(NAMED_HEAD);
  return m?.[2] ? { head: m[2], green: !!m[1] } : null;
}
// A follow-up whose worker ended within this many minutes without a result costs no try: the watcher records it (noTries) and posts
// NO_TRY for people to read.
export const QUICK_MINUTES = 5;
export const NO_TRY = `CedarLoom counts no try for the last follow-up: its worker ended within ${QUICK_MINUTES} minutes without a result.`;
// At most this many no-try records per pull request take a try back, so a worker that always crashes still reaches the safety stop.
export const MAX_NO_TRIES = 3;
// The tail of a count comment when a worker starts; a rerun or a merge in code in place of a worker has another.
export const WORKER = 'A worker is on it.';
// A review follow-up's comment, the comment the watcher posts with the findings its worker took, and a fix follow-up's count comment for them,
// which counts toward the risk class's fixRounds, not flow.followUps.
export const REVIEW = 'CedarLoom review follow-up at';
export const FINDINGS = 'CedarLoom review findings at';
export const REVIEW_FIX = 'CedarLoom review fix';
// For a worker whose brief holds a review's findings in full, which its public comment may leave out.
export const UNQUOTED = 'may hold details its public comment leaves out: quote no evidence, input, step or proposed change of a finding in a commit message, a comment, an issue, the pull request\'s text or the result file. Name a finding by its id.';
// The review follow-ups one head gets before the owner looks.
export const REVIEW_TRIES = 2;
export const reviewLine = (d: Pick<Extract<Decision, { action: 'review' }>, 'head' | 'recheck'>) => `${REVIEW} ${d.head}: ${d.recheck ? `a recheck of ${d.recheck.files.length} file(s) changed since the reviewed commit ${d.recheck.since}` : 'a full review'}. ${WORKER}`;
// A counted follow-up's comment when a worker started: the head it started on and its reasons.
export const STARTED = new RegExp(`${COUNT.source} at (\\S+): ([^]*)\\. ${WORKER.replace('.', '\\.')}`);
// A worker follow-up's count comment, a review fix's too: the head it started on, a commit id (FollowUp pushed).
export const PUSHED = new RegExp(`^(?:CedarLoom follow-up|${REVIEW_FIX}) \\d+ of \\d+ at ([0-9a-f]{40}): [^]*\\. ${WORKER.replace('.', '\\.')}`);
// What a counted follow-up's comment says of the trusted text its worker got: up to when the newest was written, which answers a person's
// text up to then (watch.mts unanswered), never one written while the worker started.
const GAVE = 'It got the trusted text up to';
export const gaveUpTo = (body: string) => Date.parse(new RegExp(`${WORKER.replace('.', '\\.')} ${GAVE} (\\S+)\\.`).exec(body)?.[1] ?? '');
const gave = (d: FollowUp) => {
  const newest = 'review' in d && d.review ? undefined : d.texts.map((t) => t.at).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1);
  return newest === undefined ? '' : ` ${GAVE} ${newest}.`;
};
// The comment the watcher posts for a follow-up, which COUNT or, for a conflict follow-up at "<default branch> <head>", CONFLICT counts.
// reran: the runs the watcher reruns in place of a worker; merged: the merge commit it pushed in place of a conflict follow-up's worker.
// merged: the merge commit the watcher pushed, or the generated files a regenerate job took from the base and regenerated, on this
// machine (here) or in the dev container; none where the followUp.redCiFix commands ran.
export const countLine = (d: FollowUp, reran: string[] = [], merged?: string | { regenerated: string[]; here?: true }) => `${'n' in d ? `${d.review ? REVIEW_FIX : 'CedarLoom follow-up'} ${d.n} of ${d.of} at ${d.head}` : `${CONFLICT} ${d.conflict}`}: ${d.reasons.join('; ')}. ${typeof merged === 'string' ? `The watcher merged the base in and pushed ${merged}: the merge applied cleanly.` : merged && !merged.regenerated.length ? 'The watcher ran the repository\'s command for red CI and pushed what it changed: no worker started.' : merged ? `The watcher merged the base in, took its side of the generated files that conflicted (${merged.regenerated.map((f) => `\`${f.replaceAll('`', "'")}\``).join(', ')}), regenerated them ${merged.here ? "with the repository's command and pushed the merge" : "in the repository's dev container and pushed the merge once its gate passed"}.` : reran.length ? `The watcher reruns the failed jobs of ${reran.join(', ')}: the run failed outside the code.` : `${WORKER}${gave(d)}`}`;
// The files `git merge-tree --write-tree --name-only --no-messages` left conflicted, from its output: the lines after the tree.
export const conflictedFiles = (out: string) => out.split('\n').slice(1).filter(Boolean);
// The log line of a follow-up whose worker started: its reasons, and for a conflict the files merging the base in left conflicted.
// pictures: the jobs whose log shows picture comparisons alone (picturesOnly), which mishap.mts counts apart.
export const startedLine = (f: FollowUp, files: string[], pictures: string[] = []) => {
  const only = f.failed.filter((name) => pictures.includes(name));
  return `${'n' in f ? `follow-up ${f.n}` : 'conflict follow-up'} started: ${f.reasons.join('; ')}${files.length ? `; conflicted files: ${files.join(', ')}` : ''}${only.length ? `; pictures only: ${only.join(', ')}` : ''}`;
};
// Whether a follow-up's reasons hold a merge conflict, which its worker resolves by merging the base in.
export const conflicted = (reasons: string[]) => reasons.some((r) => r.startsWith('a merge conflict'));
// The reason for a commit of the pull request without a verified signature on a base whose rules require signed commits; its worker re-signs.
export const UNSIGNED = 'unsigned commits';
// Where a commit without a signature may be, on a pull request with more commits than its host lists.
export const UNLISTED = 'the commits the host does not list';
// Before the names of the other branch rules its commits break, which its worker mends.
export const RULES_BROKEN = 'broken branch rules:';
// The comment with which the watcher hands a pull request to the owner when its safety stop ends the follow-ups.
export const stop = (followUps: number) => `Its safety stop against endless fix loops: at most ${followUps} follow-ups and ${FLOW.conflictFollowUps} conflict follow-up workers per pull request, for a red check or a conflict alone counted from the last time the base moved under a green head, and none after one that changed nothing (it left the head, the same checks failed after two follow-ups in a row, review threads stay unresolved on the head it answered, or a conflict stays after the conflict follow-up at the same head of the default branch).`;
export const STOPPED = 'CedarLoom stops its follow-ups here:';
export const stopComment = (why: string, followUps: number, needsHuman: string) => `${STOPPED} ${why}. ${stop(followUps)} It starts no more follow-ups for those reasons: push a fix and remove \`${needsHuman}\`, and it merges by its usual rules once green; or merge or close it yourself.`;
// The heading of the comment that posts the default a worker took in place of a question (its result's default).
export const DEFAULT = 'CedarLoom default taken:';
// At the levels low and medium, how long a pull request waits after a default taken on it before it merges, so the owner can overrule it.
export const DEFAULT_HOLD = 2 * 60 * 60_000;
export const defaultComment = (text: string, ask: Taking) => [
  DEFAULT,
  '',
  fenced(text),
  '',
  `${ask === 'full' ? `${TOOK} the worker's default. ` : ''}The worker built this in place of asking you.${ask === 'low' || ask === 'medium' ? ' The pull request merges no sooner than 2 hours after this comment.' : ''} To overrule it before the merge, reply here: a follow-up worker takes your reply. After the merge, file a new issue.`,
].join('\n');
export const questionComment = (question: Question | string) => `${QUESTION}\n\n${typeof question === 'string' ? quote(question) : formatQuestion(question)}`;
// The heading of the comment that marks the needsHuman label as set for review threads still open after their follow-ups; the head follows it.
export const THREADS_LEFT = 'CedarLoom leaves the unresolved review threads to you at';
// The heading of the comment that leaves the branch rules only the owner can meet to them; the head follows it.
export const RULES_LEFT = 'CedarLoom leaves these branch rules to you at';
// The heading of the comment that gives the owner a pull request whose jobs got no runner, and the head after it.
export const NO_RUNNER = 'CedarLoom waits for you at';
// The headings, with the head after them, of the comment on a pull request the watcher took out of its base's merge queue for a finding
// at that head, and of the one it could not take out.
export const QUEUE_LEFT = 'CedarLoom took this pull request out of the merge queue at';
export const QUEUE_KEPT = 'CedarLoom could not take this pull request out of the merge queue at';
// The heading, with the head after it, of the comment on a pull request the watcher made a draft (objection.mts).
export const DRAFTED = 'CedarLoom made this pull request a draft at';
// The heading of the comment that leaves texts asking for changes that an account whose text does not count edited, which it lists, to the owner.
export const EDITED_LEFT = 'CedarLoom leaves these edited texts to you at';
// The heading of the comment that names the Done when rows of a head's pull request that are not met or not checked, once per head.
export const ROWS_HELD = 'CedarLoom holds the merge for unmet Done when rows at';
export const rowsComment = (head: string, rows: string[], more: number, needsHuman: string | null, gate: string | null) => `${ROWS_HELD} ${head}: the pull request says that these are not met or not checked.\n\n${fenced([...rows, ...(more ? [`and ${more} more`] : [])].join('\n'))}\n\nFix or check them and bring the pull request's text up to date${needsHuman === null ? '; it stays open until then, also where nobody is asked' : `, then remove \`${needsHuman}\``}. Or accept them as they are: ${gate === null ? '' : `run \`cedarloom gate approve ${gate}\`, which covers these rows and none written later, or `}merge it yourself.`;
// The heading of the comment that says a merge waits for the owner as the merge row asks at its risk, once per pull request.
export const MERGE_WAITS = 'CedarLoom waits for you to merge this:';
// gate: the pull request as cedarloom gate takes it where its flow run just got a gate the owner can approve, else null. byHost: only the
// host merges it, as its base has a merge queue or it is part of a stack.
export const mergeComment = (risk: Risk, needsHuman: string, gate: string | null, byHost: boolean) => `${MERGE_WAITS} its checks hold nothing against it, and a merge at ${risk} risk asks you first, as your \`autonomy.level\` (or the \`merge\` row of \`autonomy.actions\`) says. ${gate === null ? 'Merge it' : `Run \`cedarloom gate approve ${gate}\`, which lets the watcher merge this head, or merge it yourself`} ${byHost ? 'at the host' : 'with `cedarloom merge` or at the host'}; a review does not approve it. After a new push, or once your settings let it merge, remove \`${needsHuman}\` and the watcher judges it again.`;
// The line that marks such a comment posted where nobody is asked, which sets no needsHuman label.
export const NO_LABEL = 'It gets no owner label.';
// The heading of each comment with which the watcher takes a default in place of asking the owner; the choice
// follows it. MORE, in the reasons of the one more follow-up a safety stop gets, so its count comment records it; OPEN, with the head
// after it (and the kind of default, other than left open, in brackets), for a pull request it leaves open, once per head and kind.
export const TOOK = 'CedarLoom decided without asking:';
// The same words in the comments posted before this version, which open pull requests and issues still carry; every reader of TOOK, MORE
// or OPEN reads a body through currentWords, or it posts the comment and takes its default again.
// Plain string searches, not a regular expression: a body of many repeated headings would take one quadratic time.
const OLD_TOOK = 'CedarLoom took (needsHuman never): ';
const OLD_TAIL = ' instead of asking';
export const currentWords = (body: string) => body.split('\n').map((line) => line.split(OLD_TOOK).map((part, i) => {
  if (i === 0) return part;
  const at = part.indexOf(OLD_TAIL, 1);
  return at < 0 ? `${OLD_TOOK}${part}` : `${TOOK} ${part.slice(0, at)}${part.slice(at + OLD_TAIL.length)}`;
}).join('')).join('\n');
export const MORE = `${TOOK} one more follow-up`;
// The reason of the one more past the conflict workers' cap, with any count: a comment naming more workers marks it taken too.
export const CAP_MORE = / \(\d+ conflict follow-up workers ran /;
// The why of the one more follow-up a count comment's reasons take (MORE), or null.
export const moreOf = (body: string) => new RegExp(`${MORE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(([^]*)\\)\\. `).exec(currentWords(body))?.[1] ?? null;
export const OPEN = `${TOOK} leaving it open at`;
// The comment of a worker that ran out of time on a pull request, which sets the needsHuman label, or keeps one already on for that reason.
export const OUT_OF_TIME = 'The CedarLoom worker on this pull request ran out of time';
// The limit of a worker stopped past its usage cap, as the out-of-time comment names it in brackets after OUT_OF_TIME.
export const CAPPED = 'its usage cap of';
export const CAP_STOP = `${OUT_OF_TIME} (${CAPPED} `;
// The reason of the follow-up that goes on once the owner set the usage cap again after its last worker stopped past it (`cedarloom cap`).
export const RAISED = 'the owner set its usage cap again after its worker stopped past it';

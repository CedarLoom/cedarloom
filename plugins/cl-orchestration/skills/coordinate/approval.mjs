// Usage: node approval.mjs <file>, the file in .cedarloom/runs/ of the working directory (the run folder, approvals.md); any other path exits 2. Checks an approval or owner question (`text.mts approval` of the cl-workflow:workflow skill writes it): exit 0 when every part is filled and no front matter is left, else one line per part on stderr and exit 1.
// Usage: node approval.mjs find <owner/name> <gate> <subject> [<head>]: the approvals already filed on that gate and subject, as a JSON list of { issue, state, what } (issues of the own account in the repository) and { file, status, what } (local questions, with a head only those naming it); exit 0 with one or more, 1 with none, 2 on an error.
// Usage: node approval.mjs file <file> <owner/name> (--title <title> | --queue), the file in the run folder: checks it as above, then files it as an issue of the repository with cl:needs-human while its issues are on, its body ending with the agent line (thread.mjs), printing { issue, url, visibility }; with --queue, issues off or a failed gh repo view, as the next question of the local queue, .cedarloom/questions/<name>-<n>.md, printing { file } (and the reason).
// Usage: node approval.mjs head <owner/name> <issue> <pull request> [<note file> --head <head> [--body <file>]]: { head, named, posted }, exit 0 while the pull request's head is the one the approval issue last named (its newest head comment, else its Head line), else 1. With a note file in the run folder holding what changed since the named head, and --head the head it describes (anything else exits 2), a moved head adds cl:needs-human, replaces the body with the checked --body file and the agent line, and posts the comment "Head: <head>" with the note, which voids the answer.
// Usage: node approval.mjs answer <file>, the file in the run folder as above. Reads the owner's answer from a filed approval, the file holding what `gh issue view <n> -R <repository> --json labels,comments,author,body,url` printed: the answer as JSON and exit 0, exit 1 while there is none, or exit 2 with one line when the file cannot be read as that output.
// Usage: node approval.mjs apply <owner/name> <number> [--start-label <label>]. Reads the issue with gh and its owner's answer as the answer mode does; on an answer takes cl:needs-human and cl:deferred off, and the start label (the policy's startLabel, default cl:ready-for-agent) too when the body holds an Approval table or an Issue line, else puts the start label on, then prints { option, text, at, labels } and exits 0; exit 1 while there is none, exit 2 with one line on an error.
// Usage: node approval.mjs card <owner/name> <number>: { hash, title, body } of the goal card that issue holds, exit 2 with one line on an error.
// Usage: node approval.mjs apply <owner/name> <number> --card <hash> --title <title> [--label <label>]... [--start-label <label>]: approves the goal card that issue holds (bot-planner.md) when its title is <title> and its title and body still give <hash>, the one the card mode printed. Posts the comment "Approved card: sha256 <hash>", then takes cl:needs-human and cl:deferred off and puts the start label and each --label (the repository's issues.labels, no cl: label) on in one edit; prints { hash, labels } and exits 0, exit 2 with one line on an error, another title or hash, an approval, a question with an Issue line or a closed issue among them. The owner's OK is the permission prompt on this command, which names the title, the hash of the text the owner saw and the labels.
// Usage: node approval.mjs queue: { file, status, issues, option, text, at, held } of each question in the local queue as JSON (issues where Issue lines name some; held: whether the answer keeps those issues back, holds), or exit 2 with one line.
// Usage: node approval.mjs repository <question file>, run from the project home, the file a name in its local queue: clones the repository an approving answer to that `repositories` question names to <project home>/<repo> and adds it to repositories.json (addRepository), printing { repo, clone }, also when both are in place already; exit 2 with one line on any refusal or failure, the list and the home unchanged.
// Usage: node approval.mjs owner-ask <state file> <verdict file> <fields file>, the fields file in the run folder: writes the fields of the question kind of text.mts (cl-workflow:workflow skill) for the owner's Orca ask to land the pull request of the state at its accepted head (ownerAsk), from the state file pr-<key>.json and the merge-checks.mjs verdict of that head, and prints the path. Exit 1 prints one line per problem (unaskable) and writes nothing; exit 2 on a usage error or a file it cannot read.
import { createHash } from 'node:crypto';
import { appendFileSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { escaped, isMain, json, OWNER_ONLY_NAMES, sh, validate } from './policy.mjs';
import { writers } from './precheck.mjs';
import { writeLocked, writeState } from './state.mjs';
import { agentPost } from './thread.mjs';

// owner/name on GitHub; . and .. are no repository name.
export const REPO = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9._-]+$/;

// The owner's ask on an Orca item to land a pull request at one head (merge.md, Owner-only): the fields of the question kind of text.mts, all constants but the facts in detail.
// merge.mjs builds them again from the state and verdict at the merge and lands only on the owner's yes to an ask whose facts are these (askMatches).
const RELEASE_MANIFEST = '.release-please-manifest.json';
const FILES_SHOWN = 20;
// The reasons of an owner verdict (merge-checks.mjs) that the owner's yes lifts.
const LIFTED = ['owner-only', 'class'];
export const LAND = 'Land it';

// { kind, id } of the review of record that the state's reviewUrl links on its own pull request, https://github.com/<repo>/pull/<n>#pullrequestreview-<id> (approve.mjs)
// or #issuecomment-<id> (a re-check's Review of record comment, review.md), else null.
export function reviewLink(state) {
  const url = typeof state?.reviewUrl === 'string' ? state.reviewUrl : '';
  const prefix = `https://github.com/${state?.repo}/pull/${state?.pr}#`;
  const link = url.toLowerCase().startsWith(prefix.toLowerCase()) ? /^(pullrequestreview|issuecomment)-([1-9][0-9]*)$/.exec(url.slice(prefix.length)) : null;
  return link ? { kind: link[1], id: link[2] } : null;
}

// The problems that keep a state and its verdict from an owner ask: the ask is for an owner verdict whose every reason the yes lifts and that then merges, and names the accepted head and the review.
// Every owner-only path shows in the ask as it is: more than FILES_SHOWN, or one with a format character (a right-to-left override), is the owner's by hand.
export function unaskable(state, verdict) {
  const reasons = Array.isArray(verdict?.ownerReasons) ? verdict.ownerReasons : [];
  const files = Array.isArray(verdict?.ownerOnly) ? verdict.ownerOnly : [];
  return [
    ...(verdict?.next === 'owner' ? [] : [`the verdict's next is ${verdict?.next}, not owner`]),
    ...reasons.filter((reason) => !LIFTED.includes(reason)).map((reason) => `the verdict's reason ${reason} stays the owner's whatever the answer`),
    ...(verdict?.afterOwner === 'merge' ? [] : [`the verdict's afterOwner is ${verdict?.afterOwner}, not merge`]),
    ...(Array.isArray(verdict?.ownerOnly) && verdict.ownerOnly.every((file) => typeof file === 'string') && typeof verdict.risk === 'string' ? [] : ['the verdict lists no owner-only files or risk class']),
    ...(files.length > FILES_SHOWN ? [`the verdict lists ${files.length} owner-only files, more than the ${FILES_SHOWN} an ask shows`] : []),
    ...(files.some((file) => typeof file === 'string' && /\p{Cf}/u.test(file)) ? ['an owner-only path holds a format character, which the ask would not show as it is'] : []),
    ...(typeof state?.repo === 'string' && REPO.test(state.repo) && Number.isInteger(state.pr) ? [] : ['the state names no repository and pull request']),
    ...(SHA.test(state?.handled?.head ?? '') ? [] : ['the state names no accepted head (handled.head)']),
    ...(SHA.test(state?.reviewedHead ?? '') ? [] : ['the state names no reviewed head (reviewedHead)']),
    ...(reviewLink(state) ? [] : [`the state's reviewUrl links no review or comment on ${state?.repo}#${state?.pr}`]),
  ];
}

// The fields of the owner's ask for the accepted head of state, from its verdict; unaskable names what keeps them from being asked.
// approve.mjs approves no critical head: there merge.mjs checks only that the review link is on this pull request at the reviewed head, and the reason says no more.
export function ownerAsk(state, verdict) {
  const files = verdict.ownerOnly.join(', ');
  const critical = verdict.risk === 'critical';
  return {
    where: 'This pull request',
    decision: 'Land it at the head named above?',
    header: 'Land PR',
    state: 'Its required checks are green, and it waits only for this answer.',
    detail: [
      `Pull request: ${state.repo}#${state.pr}`,
      `Head: ${state.handled.head}`,
      `Owner-only files: ${files || 'none'}`,
      verdict.ownerOnly.some((file) => file.toLowerCase() === RELEASE_MANIFEST) ? `Release: yes (${RELEASE_MANIFEST})` : 'Release: no',
      `Risk class: ${verdict.risk}`,
      `Review (the project bot's report): ${state.reviewUrl} at ${state.reviewedHead}`,
    ],
    options: [
      { label: LAND, effect: 'The project bot lands this head once, if its checks still pass.', tradeoff: 'A new push or a word from you on this item cancels it.' },
      { label: 'Hold', effect: 'Nothing lands, and the pull request stays open.', tradeoff: 'You land it by hand or answer a later ask.' },
    ],
    reason: critical ? 'the project bot reports a clean review of record, and landing checks only that its link names the reviewed head on this pull request' : 'the review of record passed',
    confidence: critical ? 'medium' : 'high',
    source: 'the review link in the facts above',
    whyNow: 'the pull request waits only for this answer.',
    ifNoAnswer: 'it stays open and ready, and nothing lands. A new push or a word from you on this item cancels the yes.',
  };
}

// Whether ask, the data.ask of an Orca item event, is the ask of these fields: one question with their prompt and option labels in order, and a context that starts with their state and facts, as text.mts renders them. The text after the facts is not compared.
export function askMatches(ask, fields) {
  const questions = Array.isArray(ask?.questions) ? ask.questions : [];
  const [question] = questions;
  const labels = Array.isArray(question?.options) ? question.options.map((option) => option?.label) : [];
  const facts = `${fields.state}\n${fields.detail.map((line) => `- ${line}\n`).join('')}`;
  return questions.length === 1 && question.prompt === `${fields.where}: ${fields.decision}`
    && JSON.stringify(labels) === JSON.stringify(fields.options.map((option) => option.label))
    && typeof ask.context === 'string' && ask.context.startsWith(facts);
}
const FRONT = 'Front matter';
// A placeholder (<owner/repo>) starts with a letter: a URL autolink (<https://example.com/plan>) and a comparison (<5 sessions) are an answer.
const PLACEHOLDER = /<(?![a-z][a-z0-9+.-]*:\S)[a-z][^<>]*>/i;
// These leave the answer open, with or without punctuation or invisible characters around them; "none" is an answer, as for Owner steps.
const OPEN = /^[^\p{L}\p{N}]*(tbd|todo|n\/a)[^\p{L}\p{N}]*$/iu;
// Up to the last ")" every "](" finds its ")", so no attempt fails after a long scan: linear, where the pattern alone is quadratic on many "](".
const untargeted = (text) => { const end = text.lastIndexOf(')') + 1; return text.slice(0, end).replace(/\]\([^)]*\)/g, ']') + text.slice(end); };
// Tags GitHub shows as formatting, not as text.
const FORMAT = /<(b|br|code|del|em|i|ins|kbd|s|strong|sub|sup)\s*\/?>/gi;
// What the owner sees of a cell: a closing tag, a formatting tag, an entity and a link target show no text, and emphasis, strike and code marks are no text. HTML comments are gone before cells are read (missing).
const shown = (cell) => untargeted(cell
  .replace(/<\/[a-z][^<>]*>/gi, '')
  .replace(FORMAT, '')
  .replace(/&(#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi, ' '))
  .replace(/[*_~`]/g, '')
  .trim();
// A code span shows a <...> after a name as written, such as Promise<void>; a <...> on its own there is still a placeholder, and a formatting tag is none.
const SPAN_PLACEHOLDER = new RegExp(`(?<![\\p{L}\\p{N}_$])(?!${FORMAT.source})${PLACEHOLDER.source}`, 'iu');
// An escaped backtick opens no code span.
const SPAN = /(?<!\\)`[^`]*`/g;
const placeholder = (cell) => PLACEHOLDER.test(shown(cell.replace(SPAN, ''))) || (cell.match(SPAN) ?? []).some((span) => SPAN_PLACEHOLDER.test(span));
const filled = (cell = '') => { const text = shown(cell); return /[\p{L}\p{N}]/u.test(text) && !OPEN.test(text) && !placeholder(cell); };

// The label that starts an option row, such as "(a)".
const labelOf = (option) => /^\([^()]+\)/.exec(shown(option))?.[0];
const COMMENT = /<!--[\s\S]*?(-->|$)/g;

// A table row's cells, or null for a line that is no row. \| is a pipe inside a cell.
const cells = (line) => /^\s*\|(.*)\|\s*$/.exec(line)?.[1].split(/(?<!\\)\|/).map((cell) => cell.trim()) ?? null;

// The rows of each table whose header's first cell is head, a table ending at the first line that is no row.
function tables(text, head) {
  const found = [];
  let rows = null;
  for (const row of text.split(/\r?\n/).map(cells)) {
    if (!row) rows = null;
    else if (!rows) { if (row[0] === head) found.push(rows = []); }
    else if (!row.every((cell) => /^:?-+:?$/.test(cell))) rows.push(row);
  }
  return found;
}

// The Approval rows that the approval kind of text.mts (cl-workflow:workflow skill) writes: a row added there is added here.
const ROWS = ['Work if approved', 'Runs on', 'Review', 'Merges', 'Owner steps', 'Cost', 'Undo'];

// The names of the parts that keep the text from being posted: a part that is absent, empty or still holds a <...> placeholder, a Recommended line that names another option than the first, and front matter left in.
export function missing(text) {
  // A table inside a comment over several lines shows the owner nothing.
  text = text.replace(COMMENT, '');
  const line = (label) => filled(new RegExp(`^${label}:(.*)$`, 'm').exec(text)?.[1].trim());
  // The owner may read any Approval table, and either occurrence of a row that is there twice.
  const approval = tables(text, 'Approval').flat();
  const row = (name) => { const found = approval.filter(([first]) => first === name); return found.length > 0 && found.every(([, cell]) => filled(cell)); };
  const options = tables(text, 'Option')[0] ?? [];
  // The owner answers with a label, such as "a": each option row starts with its own.
  const labels = options.map(([option]) => labelOf(option));
  // The question queue offers the recommended option first; every cell is filled.
  const chosen = options.length >= 2
    && options.every(([option, impact, tradeOff], i) => filled(option) && filled(impact) && filled(tradeOff) && option.includes('(Recommended)') === (i === 0))
    && labels.every(Boolean) && new Set(labels.map((label) => label.toLowerCase())).size === labels.length
    && !options.flat().some(placeholder);
  // The question queue takes its recommendation from the Recommended line and the first option from the table: every such line must name that option.
  const label = labels[0];
  const agrees = !chosen || (label && [...text.matchAll(/^Recommended:(.*)$/gm)].every(([, said]) => shown(said).startsWith(label)));
  return [
    // Posted with the body, the front matter would show as text: its labels go on the command line.
    ...(/^\s*---[ \t]*(\r?\n|$)/.test(text) ? [FRONT] : []),
    // find reads the gate and subject at the start of the What line.
    ...(line('What') && filedAs(text) ? [] : ['What']),
    // find and head read a Head line as a 40-character commit id.
    ...(/^Head:/m.test(text) && !headOf(text) ? ['Head'] : []),
    ...(line('Context') ? [] : ['Context']),
    ...(line('Recommended') && agrees ? [] : ['Recommended']),
    ...['Source', 'Confidence'].filter((label) => !line(label)),
    ...ROWS.filter((name) => !row(name)),
    ...(chosen ? [] : ['Options']),
    ...['Why now', 'Answer'].filter((label) => !line(label)),
  ];
}

// The letter of the option a comment names alone, as its label, such as "(a)", or its letter, in any case, with or without a full stop; null unless exactly one option row has that label.
// Only a label of one letter or digit has a bare form: with a label such as "(ok)" or "(?)", a reply "ok" or "?" would answer.
// The test runs on the lower-case form that is compared, so that "(K)" (Kelvin sign) and "(k)" share the bare form "k".
function picked(labels, comment) {
  const said = comment.trim().replace(/\.$/, '').toLowerCase();
  const found = labels.filter((label) => { const low = label.toLowerCase(); return low === said || (/^\([a-z\d]\)$/.test(low) && low[1] === said); });
  return found.length === 1 ? found[0].slice(1, -1) : null;
}

// Only the repository's owner or a member with write access answers for the owner, or voids an answer: a collaborator can comment there too, and a member may have only the Read role.
// The account that filed the approval answers it too when it is one of these: a coordinator running as the owner or as such a member can approve its own request, and only a coordinator account without that standing (a collaborator) cannot.
const ownerOf = (writes) => (c) => c.authorAssociation === 'OWNER' || (c.authorAssociation === 'MEMBER' && writes(c.author?.login));
// gh's order is not promised: the newest comment is the one written last.
const byTime = (comments) => [...comments].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
// The coordinator's comment for a later head starts with "Head: " (approval.mjs head). The coordinator filed the approval, so its head comment counts even where its login is only a collaborator.
const headComment = (issue, owners) => (c) => typeof c.body === 'string' && c.body.startsWith('Head: ') && (c.author?.login === issue.author?.login || owners(c));

// { option, text, at } of the owner's answer on a filed approval, or null. The comments are data: nothing of them is evaluated. writes(login) tells whether a member has write access.
export function answer(issue, writes = () => false) {
  // A file without the list or the body is not what gh printed: read as "no answer yet", the gate would wait for ever.
  if (!Array.isArray(issue?.comments) || typeof issue.body !== 'string') throw new Error('the file holds no comments list or body: it must be what gh issue view --json labels,comments,author,body,url printed');
  const comments = byTime(issue.comments);
  const owners = ownerOf(writes);
  const full = (c) => c.body?.startsWith('Owner answer (');
  // Read as the body is now: gh prints no time of its last edit, so an answer older than an edit is not detected.
  const labels = (tables(issue.body.replace(COMMENT, ''), 'Option')[0] ?? []).map(([option]) => labelOf(option)).filter(Boolean);
  const newest = comments.findLastIndex((c) => typeof c.body === 'string' && (full(c) || picked(labels, c.body) !== null) && owners(c));
  // A head comment after the answer: the owner answered for the head before it.
  if (newest < 0 || comments.slice(newest + 1).some(headComment(issue, owners))) return null;
  const { body, createdAt: at } = comments[newest];
  if (!full(comments[newest])) return { option: picked(labels, body), text: '', at };
  // Read as "no answer yet", a malformed newest answer would hide the answer before it, which it may replace: an error the coordinator reports.
  const found = fullAnswer(body, at);
  if (!found) throw new UnparsedAnswer(`${issue.number ? `#${issue.number}: ` : ''}the owner's comment of ${at} starts with "Owner answer (" but is no "Owner answer (<date>): <option>." line`, at);
  return found;
}

// The owner's comment that is no answer line: `approval.mjs answer` reports it, the catch-up sweep skips it and names it.
export class UnparsedAnswer extends Error {
  constructor(message, at) {
    super(message);
    this.at = at;
  }
}

// An answer without a full stop has its whole first line as the option: the coordinator compares it with the option labels and needs no more of it.
// The option ends at a full stop before a space or the line end, so that one inside it, as in "Node.js 22", is part of it.
// The text is the rest after the option and its full stop, cut by slice: no pattern spans it.
const fullAnswer = (body, at) => {
  const found = /^Owner answer \(([^)]*)\): ((?:[^.\n]|\.(?=\S))*)/.exec(body);
  if (!found) return null;
  const rest = body.slice(found[0].length);
  return { option: found[2].trim().slice(0, 200), text: (rest.startsWith('.') ? rest.slice(1) : rest).trim(), at: at ?? found[1] };
};

// The labels of a question that waits for the owner, and the default startLabel (approvals.md, Labels and title).
const ASKING = ['cl:needs-human', 'cl:deferred'];
const START = 'cl:ready-for-agent';

// The start label from a command line, refused where cedarloom.json would refuse it as startLabel; flag names the option in the error.
function startLabel(label = START, flag = '--start-label') {
  const [error] = validate({ startLabel: label });
  if (error) throw new Error(`${flag} ${error.message}`);
  return label;
}

// gh refuses to remove a label the repository lacks, so only the issue's own go; an approval (an Approval table) or a question with an Issue line gets no start label and loses one it has, as its work lives in the issue or pull request it names.
// start is the project's startLabel: another label would mark work its coordinator never picks. extra, a goal card's further labels, go on with it in one edit.
function settle(repo, issue, exec, start = START, extra = []) {
  const labels = issue.labels.map((label) => String(label.name));
  const approval = tables(issue.body.replace(COMMENT, ''), 'Approval').length > 0 || namedIssues(issue.body).length > 0;
  // Without cl:needs-human, an approval that kept the start label would read as work to start (precheck.mjs pickable).
  const off = labels.filter((name) => [...ASKING, ...(approval ? [start.toLowerCase()] : [])].includes(name.toLowerCase()));
  // GitHub matches labels without case.
  const seen = new Set(labels.map((name) => name.toLowerCase()));
  const on = approval ? [] : [start, ...extra].filter((name) => !seen.has(name.toLowerCase()) && seen.add(name.toLowerCase()));
  if (off.length || on.length) exec('gh', ['issue', 'edit', String(issue.number), '-R', repo, ...off.flatMap((name) => ['--remove-label', name]), ...on.flatMap((name) => ['--add-label', name])]);
  return [...labels.filter((name) => !off.includes(name)), ...on];
}

// The hash an approved card pins: sha256 over its title, a line break and its body, as gh and the REST API print them (an empty body as none). A title is one line, so no other title and body give the same text.
export const cardHash = (title, body) => createHash('sha256').update(`${title}\n${body ?? ''}`).digest('hex');
// The comment apply --card posts, the newest of which precheck.mjs compares with the card's text at pickup.
export const CARD = /^Approved card: sha256 ([0-9a-f]{64})$/;

// The goal card in issue number of repo with its hash, refused where it is no card: a closed issue, an approval or a question naming an issue, whose start label settle would take off.
function readCard(repo, number, exec) {
  const issue = JSON.parse(exec('gh', ['issue', 'view', String(number), '-R', repo, '--json', 'number,state,title,labels,body']));
  if (issue.state !== 'OPEN') throw new Error(`issue ${number} of ${repo} is not open: only an open card is approved`);
  if (tables(String(issue.body).replace(COMMENT, ''), 'Approval').length || namedIssues(issue.body).length) throw new Error(`issue ${number} of ${repo} is an approval or names an issue, no goal card: apply it without --card`);
  return { issue, hash: cardHash(issue.title, issue.body) };
}

// { hash, title, body } of the goal card in issue number of repo, for the owner to read before the approval names that hash.
export function card(repo, number, exec) {
  const { issue, hash } = readCard(repo, number, exec);
  return { hash, title: issue.title, body: issue.body };
}

// { hash, labels } after approving the goal card in issue number of repo while its title is title and its text still gives expected, the hash the owner's OK names: an edit after the owner read the card fails here.
// The title is checked too, so the permission prompt shows the owner words of the card, not only its hash. labels go on with the start label.
// The hash comment comes before the label edit, so a failed edit leaves no card that starts without a pinned text.
export function approveCard(repo, number, { expected, title, labels = [] }, exec, start = START) {
  const { issue, hash } = readCard(repo, number, exec);
  if (issue.title !== title) throw new Error(`the card ${repo}#${number} has the title ${JSON.stringify(issue.title)}, not ${JSON.stringify(title)}: show the owner the card as it is now`);
  if (hash !== expected) throw new Error(`the card ${repo}#${number} gives the hash ${hash}, not ${expected}: it changed since it was read, so show the owner the card as it is now`);
  exec('gh', ['issue', 'comment', String(number), '-R', repo, '--body', `Approved card: sha256 ${hash}`]);
  return { hash, labels: settle(repo, issue, exec, start, labels) };
}

// { option, text, at, labels } of the owner's answer on issue number of repo after its label edit, or null with no edit. exec(cmd, args) gives stdout or throws.
export function apply(repo, number, exec, start = START) {
  const issue = JSON.parse(exec('gh', ['issue', 'view', String(number), '-R', repo, '--json', 'number,labels,comments,author,body']));
  const found = answer(issue, writers(repo, exec));
  return found && { ...found, labels: settle(repo, issue, exec, start) };
}

// The local question queue (approvals.md): a folder that is a link is refused, as the run folder is.
const QUEUE = join('.cedarloom', 'questions');
function ownDir(folder, create) {
  const root = realpathSync('.');
  const dir = join(root, folder);
  // Checked before mkdir, which would follow a link.
  for (const at of [dirname(dir), dir]) if (existsSync(at) && realpathSync(at) !== at) throw new Error(`refused: ${at.slice(root.length + 1)} is a link`);
  if (create) mkdirSync(dir, { recursive: true });
  else if (!existsSync(dir)) return null;
  return dir;
}
const queueDir = (create) => ownDir(QUEUE, create);
// git exits 128 on any fatal error, and its message is translated: only without a .git here or above is there no repository.
const inRepository = () => { for (let at = realpathSync('.'); ; at = dirname(at)) { if (existsSync(join(at, '.git'))) return true; if (dirname(at) === at) return false; } };

// The file identity (lstat dev:ino) of a path; bigint, since a Windows file ID can exceed 2^53.
const identity = (path) => { const { dev, ino } = lstatSync(path, { bigint: true }); return `${dev}:${ino}`; };

// The identities of the .md files git tracks below the working directory that exist; none outside a repository.
// By identity, not by name: a file system can open one file under several names (case, ſ for s, ﬆ for st on macOS, Unicode normalization).
// lstat, so a tracked link marks itself and not the file it points to.
function trackedFiles() {
  let listed;
  try {
    listed = sh('.', 'git', ['ls-files', '-z', '--', '*.md']);
  } catch (e) {
    if (e.status === 128 && !inRepository()) return new Set();
    throw e;
  }
  return new Set(listed.split('\0').filter((path) => path && existsSync(path)).map(identity));
}

// Adds an existing folder of the working directory to info/exclude unless git ignores it already.
function keepOut(folder, run) {
  try {
    // --no-index: a folder holding a tracked file reads as not ignored otherwise.
    run('git', ['check-ignore', '-q', '--no-index', folder]);
  } catch (e) {
    // 1: not ignored; 128 outside a repository: nothing to keep out.
    // An exclude pattern with a slash matches from the repository root, so it names the folder from there,
    // with the pattern characters of the folder names escaped (https://git-scm.com/docs/gitignore#_pattern_format).
    if (e.status === 1) {
      const prefix = run('git', ['rev-parse', '--show-prefix']).replace(/\n$/, '');
      if (/[\r\n]/.test(prefix)) throw new Error('refused: the folder path holds a line break, which no exclude line can name');
      const exclude = resolve(run('git', ['rev-parse', '--git-path', 'info/exclude']).trim());
      mkdirSync(dirname(exclude), { recursive: true });
      appendFileSync(exclude, `\n/${prefix.replace(/[\\[*?]/g, '\\$&')}${folder.replaceAll(sep, '/')}/\n`);
      // A .gitignore pattern that re-includes the folder ranks above info/exclude (https://git-scm.com/docs/gitignore).
      try {
        run('git', ['check-ignore', '-q', '--no-index', folder]);
      } catch (again) {
        if (again.status === 1) throw new Error(`refused: a .gitignore pattern keeps ${folder} visible to git, so git add could stage its files`);
        throw again;
      }
    } else if (e.status !== 128 || inRepository()) throw e;
  }
}

// Files the approval text as the next question <project>-<n>.md of the queue, never over an existing file, and keeps the queue out of git.
export function fileQuestion(text, project, run) {
  // A project name reads as a repository name does (REPO).
  if (!/^(?!\.\.?$)[A-Za-z0-9._-]+$/.test(project)) throw new Error(`no plain project name: ${project}`);
  // The answer is the last Owner answer line, so the filed text carries none: every such line comes after it.
  if (/^Owner answer \(/m.test(text)) throw new Error('refused: the question text holds a line starting "Owner answer ("');
  const dir = queueDir(true);
  keepOut(QUEUE, run);
  const taken = readdirSync(dir).filter((name) => name.startsWith(`${project}-`)).map((name) => /^(\d+)\.md$/.exec(name.slice(project.length + 1))?.[1]).filter(Boolean).map(Number);
  const name = `${project}-${Math.max(0, ...taken) + 1}.md`;
  writeFileSync(join(dir, name), `Status: open\n\n${text}`, { flag: 'wx' });
  return name;
}

// { file, body } of each question file in the queue, { file, error } for a file that is no question, so one broken file holds back no other answer.
function questions() {
  const dir = queueDir(false);
  const names = dir ? readdirSync(dir).filter((name) => name.endsWith('.md')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })) : [];
  const tracked = names.length ? trackedFiles() : new Set();
  return names.map((file) => {
    // A tracked file came with a commit, which a merged pull request can carry: only an untracked local file is the owner's.
    if (tracked.has(identity(join(dir, file)))) return { file, error: 'is tracked by git: a question counts only as an untracked local file' };
    try {
      return { file, body: readFileSync(join(dir, file), 'utf8') };
    } catch (e) {
      // A folder or a dangling link by a question's name.
      return { file, error: `cannot be read (${e.code ?? e.message})` };
    }
  });
}

// { file, status, option, text, at } of a question file of the queue; option, text and at only for an answered one; { file, error } for a file that is no question.
function question({ file, body, error }) {
  if (error) return { file, error };
  const status = /^Status: (open|answered|deferred)\r?$/.exec(body.split('\n', 1)[0])?.[1];
  if (!status) return { file, error: 'the first line is no Status line (open, answered or deferred)' };
  const issues = namedIssues(body);
  if (status !== 'answered') return { file, status, ...(issues.length && { issues }) };
  const found = fullAnswer(body.slice(body.lastIndexOf('\nOwner answer (') + 1));
  return found ? { file, status, ...(issues.length && { issues }), ...found, held: holds(found.option, body) } : { file, error: 'answered, but no Owner answer line' };
}

// Each question in the queue, as question() reads it.
export const readQueue = () => questions().map(question);

// The work issues a question holds back from Pick, from its lines `Issue: <owner/repo>#<n>` (approvals.md, Labels and title).
// Every such line counts, also one inside a comment or code block: naming more only holds more, where reading Markdown as GitHub shows it could miss the real line.
const namedIssues = (text) => [...String(text).matchAll(/^Issue: ([A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+#[1-9]\d*)\r?$/gm)].map(([, ref]) => ref);

// Whether an answer keeps the work its question holds back: it does unless its option names exactly one option row of body whose text does not start with Hold,
// by label ("b" or "(b)"), by text, or both, as the question queue records the option it offered; "(Recommended)" is no part of the name. A row such as "Remove the hold" is no Hold.
export function holds(option, body = '') {
  const plain = (text) => text.replace(/\(recommended\)/gi, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const said = plain(String(option).replace(/\.$/, ''));
  const textOf = (cell) => plain(cell.slice(labelOf(cell)?.length ?? 0));
  const rows = (tables(body.replace(COMMENT, ''), 'Option')[0] ?? []).map(([cell]) => shown(cell)).filter((cell) => {
    const label = labelOf(cell)?.toLowerCase() ?? '';
    return said !== '' && [plain(cell), label, label.slice(1, -1), textOf(cell)].includes(said);
  });
  return rows.length !== 1 || /^hold\b/.test(textOf(rows[0]));
}

// The numbers of repo's issues that a question still waits on, which Pick leaves (precheck.mjs): each an open issue of asked or a local question names while its answer is missing or holds it.
// A queue file that is no question throws, so nothing starts on a guess; an owner comment that is no answer line leaves its question open (the catch-up sweep names it).
export function waiting(repo, asked, queue, writes) {
  const open = (found, body) => !found || holds(found.option, body);
  const read = (issue) => {
    try {
      return answer(issue, writes);
    } catch (e) {
      if (e instanceof UnparsedAnswer) return null;
      throw e;
    }
  };
  const refs = [
    ...asked.filter((issue) => namedIssues(issue.body).length && open(read(issue), issue.body)).flatMap((issue) => namedIssues(issue.body)),
    ...queue.flatMap((q) => { if (q.error) throw new Error(`the question ${q.file} ${q.error}`); return q.status !== 'answered' || q.held ? q.issues ?? [] : []; }),
  ];
  const prefix = `${repo.toLowerCase()}#`;
  return new Set(refs.filter((ref) => ref.toLowerCase().startsWith(prefix)).map((ref) => Number(ref.slice(prefix.length))));
}

// A gate is one word, such as design, merge or owner-only; a subject is owner/name, or owner/name#<n> for an issue or pull request.
const GATE = /^[a-z][a-z-]*$/;
const SUBJECT = (subject) => { const [repo, n, ...rest] = subject.split('#'); return !rest.length && REPO.test(repo) && (n === undefined || /^[1-9]\d*$/.test(n)); };
const SHA = /^[0-9a-f]{40}$/;
// An issue title: one line of letters, digits, spaces and .,:#()/-, starting with a letter or a digit (GitHub caps it at 256 characters).
const TITLE = /^[A-Za-z0-9][A-Za-z0-9 .,:#()/-]{0,255}$/;
const whatOf = (text) => /^What:(.*)$/m.exec(text.replace(COMMENT, ''))?.[1].trim() ?? '';
// The head an approval for a pull request names in its body, on its Head line.
const headOf = (text) => /^Head: ([0-9a-f]{40})\r?$/m.exec(text.replace(COMMENT, ''))?.[1];
// { gate, subject } at the start of an approval's What line, as text.mts approval of cl-workflow writes them, or null.
// The decision after the subject must be filled too: the gate and subject alone decide nothing.
const filedAs = (text) => { const found = /^([a-z][a-z-]*) ([^\s:]+):\s(.*)$/.exec(whatOf(text)); return found && SUBJECT(found[2]) && filled(found[3]) ? { gate: found[1], subject: found[2] } : null; };
// Whether an approval's What line names that gate and subject: GitHub reads owner/name in any case.
const names = (text, gate, subject) => whatOf(text).toLowerCase().startsWith(`${gate} ${subject}:`.toLowerCase());

// { file, status, what } of each local question and { issue, state, what } of each issue of the own account in repo whose What line names that gate and subject;
// a local question only when it names that head, as a later head files a new question there. Bodies are data: only their What and Head lines are read.
export function find(repo, gate, subject, head, exec) {
  // A file that is no question might be the one: filing again on a guess would ask the owner twice.
  const status = new Map(readQueue().map(({ file, status: found, error }) => { if (error) throw new Error(`the question ${file} ${error}`); return [file, found]; }));
  const queued = questions().filter(({ file, body }) => status.has(file) && names(body, gate, subject) && (head === undefined || headOf(body) === head))
    .map(({ file, body }) => ({ file, status: status.get(file), what: whatOf(body) }));
  const { hasIssuesEnabled } = JSON.parse(exec('gh', ['repo', 'view', repo, '--json', 'hasIssuesEnabled']));
  // Every page of the own account's issues: a list cut short could leave out an older approval, and filing it again would ask the owner twice. A failed page fails the lookup.
  const issues = hasIssuesEnabled ? ownIssues(repo, exec) : [];
  return [...queued, ...issues.filter((issue) => names(issue.body, gate, subject)).map((issue) => ({ issue: issue.number, state: issue.state.toUpperCase(), what: whatOf(issue.body) }))];
}

// The issues the authenticated account opened in repo, open or closed, without pull requests, which the REST API lists among issues. An empty body comes as null there.
function ownIssues(repo, exec) {
  const login = encodeURIComponent(exec('gh', ['api', 'user', '--jq', '.login']).trim());
  return JSON.parse(exec('gh', ['api', '--paginate', '--slurp', `repos/${repo}/issues?state=all&creator=${login}&per_page=100`])).flat().filter((issue) => !issue.pull_request).map((issue) => ({ ...issue, body: issue.body ?? '' }));
}

// Files a checked approval: as an issue of repo with cl:needs-human while its issues are on, its body ending with the agent line, else, with queue, or when gh cannot tell, as the next question of the local queue.
export function file(text, repo, { title, queue }, exec, run) {
  const local = (reason) => ({ file: fileQuestion(text, repo.split('/')[1], run), ...(reason && { reason }) });
  if (queue) return local();
  let view;
  try {
    view = JSON.parse(exec('gh', ['repo', 'view', repo, '--json', 'visibility,hasIssuesEnabled']));
  } catch (e) {
    return local(`gh repo view failed: ${String(e.stderr || e.message).trim().split('\n')[0]}`);
  }
  if (!view.hasIssuesEnabled) return local('issues are off');
  const url = exec('gh', ['issue', 'create', '-R', repo, '--title', title, '--body', agentPost(text), '--label', 'cl:needs-human']).trim();
  return { issue: Number(/\/issues\/(\d+)$/.exec(url)?.[1]), url, visibility: view.visibility };
}

// The folders of a project home, and the names that are the owner's at any depth (policy.mjs): no clone takes them.
const HOME_NAMES = ['clones', 'checkouts', 'results', 'prompts', 'state', 'memory', ...OWNER_ONLY_NAMES].map((name) => name.toLowerCase());

// { repo, clone } after adding the repository that the answered queue question file names on its What line, `repositories <owner/repo>: ...`, to the project home,
// the working directory: clone(repo, dir) clones it into a temporary folder there, renamed to <repo>, then repositories.json lists it. The answer must take an option that is no Hold,
// the owner be that of the list's first entry, and no list entry, file or folder of the home have its name, in any case. A rerun after the add, the repository listed and its clone in place, changes nothing and succeeds. A failed step leaves the list and the home as they were.
export function addRepository(file, clone) {
  let list;
  try { list = JSON.parse(readFileSync('repositories.json', 'utf8')); } catch (e) { throw new Error(`repositories.json is unreadable: ${e.code ?? e.message}`); }
  if (!Array.isArray(list) || !list.length || !list.every((entry) => typeof entry === 'string' && REPO.test(entry))) throw new Error('repositories.json holds no list of owner/repo');
  // A name from the queue, never a path.
  const found = questions().find((q) => q.file === file);
  if (!found) throw new Error(`no question ${file} in the local queue`);
  const asked = question(found);
  if (asked.error) throw new Error(`the question ${file} ${asked.error}`);
  if (asked.status !== 'answered' || asked.held) throw new Error(`the question ${file} is ${asked.status === 'answered' ? 'held by its answer' : asked.status}: only an approving answer adds a repository`);
  const { gate, subject: repo } = filedAs(found.body) ?? {};
  if (gate !== 'repositories' || repo.includes('#')) throw new Error(`the question ${file} is no repositories question for one repository`);
  const [owner, name] = repo.split('/');
  if (owner.toLowerCase() !== list[0].split('/')[0].toLowerCase()) throw new Error(`${repo} is not of ${list[0].split('/')[0]}, the owner of the list's first repository`);
  if (HOME_NAMES.includes(name.toLowerCase())) throw new Error(`refused: ${name} is the name of a project home's own folder or file`);
  const at = resolve(name);
  const listed = list.find((entry) => entry.toLowerCase() === repo.toLowerCase());
  if (listed && existsSync(join(at, '.git'))) return { repo: listed, clone: at };
  const taken = [...list.map((entry) => entry.split('/')[1]), ...readdirSync('.')].find((entry) => entry.toLowerCase() === name.toLowerCase());
  if (taken !== undefined) throw new Error(`refused: the list or the project home has ${taken} already`);
  const tmp = mkdtempSync(resolve('.repository-'));
  try {
    clone(repo, join(tmp, name));
    renameSync(join(tmp, name), at);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  try {
    // Read again under the list's write lock: another run may have added a repository during the clone.
    writeLocked(resolve('repositories.json'), () => {
      const now = JSON.parse(readFileSync('repositories.json', 'utf8'));
      const same = now.find((entry) => entry.split('/')[1].toLowerCase() === name.toLowerCase());
      if (same !== undefined) throw new Error(`refused: the list has ${same} already`);
      writeState(resolve('repositories.json'), [...now, repo]);
    });
  } catch (e) {
    rmSync(at, { recursive: true, force: true });
    throw e;
  }
  return { repo, clone: at };
}

// { head, named, posted } for the approval issue number of repo on pull request pr: head is the pull request's head, named the one the approval last named
// (the newest head comment, else its Head line). When they differ and note holds what changed, it adds cl:needs-human, replaces the body with bodyText and the agent line where body is given,
// then posts the comment "Head: <head>" with the note from a file in dir, which voids the answer: the comment comes last, so a rerun after a failure repeats the rest.
export function head(repo, number, pr, { note, expected, body, bodyText, dir }, exec, writes) {
  const issue = JSON.parse(exec('gh', ['issue', 'view', String(number), '-R', repo, '--json', 'labels,comments,author,body']));
  const current = JSON.parse(exec('gh', ['pr', 'view', String(pr), '-R', repo, '--json', 'headRefOid'])).headRefOid;
  if (!SHA.test(current ?? '')) throw new Error(`gh printed no head for pull request ${pr}`);
  const said = byTime(issue.comments).findLast(headComment(issue, ownerOf(writes)));
  const named = said ? /^Head: ([0-9a-f]{40})\r?$/m.exec(said.body.split('\n', 1)[0])?.[1] : headOf(issue.body);
  if (!named) throw new Error(`issue ${number} names no head: no head comment or Head line with a commit id`);
  // The note describes the head it was written for: a head that moved again since gets its own note.
  if (note !== undefined && expected !== current) throw new Error(`pull request ${pr} is at ${current}, not ${expected}: write the note for that head`);
  if (named === current || note === undefined) return { head: current, named, posted: false };
  // A later head lives in comments only: a body naming it would read as named after a failed comment, and the comment would never be posted.
  if (body !== undefined && headOf(bodyText) !== headOf(issue.body)) throw new Error(`the --body text must keep the Head line of issue ${number}: a later head goes into the comment`);
  if (!issue.labels.some((label) => String(label.name).toLowerCase() === ASKING[0])) exec('gh', ['issue', 'edit', String(number), '-R', repo, '--add-label', ASKING[0]]);
  if (body !== undefined) exec('gh', ['issue', 'edit', String(number), '-R', repo, '--body', agentPost(bodyText)]);
  const comment = join(dir, `head-${number}-${current}.md`);
  // A link planted by the comment's name is not followed.
  writeFileSync(comment, agentPost(`Head: ${current}\n\n${note}`), { flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW });
  exec('gh', ['issue', 'comment', String(number), '-R', repo, '--body-file', comment]);
  return { head: current, named, posted: true };
}

// The path comes from a session's command line: a file that resolves outside the run folder, through .. or a link, is not read,
// and neither is a run folder that is itself a link.
const inRuns = (file) => { try { const real = realpathSync(file); return real.startsWith(join(realpathSync('.'), '.cedarloom', 'runs') + sep) ? real : null; } catch { return null; } };

const say = (message) => console.error(escaped(message.split('\n')[0]));

if (isMain(import.meta.url) && process.argv[2] === 'owner-ask') {
  try {
    const args = process.argv.slice(3);
    if (args.length !== 3) throw new Error('usage: node approval.mjs owner-ask <state file> <verdict file> <fields file>');
    const [stateFile, verdictFile, out] = args;
    if (!inRuns(dirname(resolve(out)))) throw new Error(`refused: ${out} is no file in .cedarloom/runs/ of the working directory`);
    const [state, verdict] = [stateFile, verdictFile].map((path) => JSON.parse(readFileSync(path, 'utf8')));
    const problems = unaskable(state, verdict);
    for (const problem of problems) say(problem);
    if (problems.length) process.exitCode = 1;
    else {
      // A link planted at the out path is not followed.
      writeFileSync(out, `${json(ownerAsk(state, verdict))}\n`, { flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW });
      console.log(out);
    }
  } catch (e) {
    say(e.message);
    process.exitCode = 2;
  }
} else if (isMain(import.meta.url)) {
  process.exitCode = 1;
  // "answer" is the mode even without a file, so that the usage error exits 2 and never reads as "no answer yet".
  const argv = process.argv.slice(2);
  const mode = ['answer', 'apply', 'card', 'file', 'find', 'head', 'queue', 'repository'].includes(argv[0]) ? argv.shift() : 'check';
  const exec = (cmd, cmdArgs) => sh('.', cmd, cmdArgs);
  try {
    // Only these modes take options: the others read each argument as a path or a name.
    const options = { apply: { 'start-label': { type: 'string' }, card: { type: 'string' }, title: { type: 'string' }, label: { type: 'string', multiple: true } }, file: { title: { type: 'string' }, queue: { type: 'boolean' } }, head: { body: { type: 'string' }, head: { type: 'string' } } }[mode];
    const { values, positionals: args } = options ? parseArgs({ args: argv, options, allowPositionals: true }) : { values: {}, positionals: argv };
    const counts = { check: [1], answer: [1], apply: [2], card: [2], file: [2], find: [3, 4], head: [3, 4], queue: [0], repository: [1] }[mode];
    if (!counts.includes(args.length)) throw new Error('usage: node approval.mjs [answer] <file>, find <owner/name> <gate> <subject> [<head>], file <file> <owner/name> (--title <title> | --queue), head <owner/name> <issue> <pull request> [<note file> --head <head> [--body <file>]], apply <owner/name> <number> [--card <hash> --title <title> [--label <label>]...] [--start-label <label>], card <owner/name> <number>, owner-ask <state file> <verdict file> <fields file>, repository <question file>, or queue');
    const start = startLabel(values['start-label']);
    const [first, second, third, fourth] = args;
    const number = (value) => /^[1-9]\d*$/.test(value ?? '');
    const repo = { apply: first, card: first, find: first, head: first, file: second }[mode];
    if (repo !== undefined && !REPO.test(repo)) throw new Error(`no repository as owner/name: ${repo}`);
    if ((['apply', 'card'].includes(mode) && !number(second)) || (mode === 'head' && !(number(second) && number(third)))) throw new Error(`no issue or pull request number: ${args.join(' ')}`);
    if (mode === 'file' && !values.queue && !TITLE.test(values.title ?? '')) throw new Error('--title takes one line of letters, digits, spaces and .,:#()/-, starting with a letter or a digit; or pass --queue');
    const refuse = (path) => { process.exitCode = 2; throw new Error(`refused: ${path} is no file in .cedarloom/runs/ of the working directory`); };
    if (fourth !== undefined && mode === 'find' && !SHA.test(fourth)) throw new Error(`no head as a 40-character commit id: ${fourth}`);
    const paths = { check: [first], answer: [first], file: [first], head: [fourth, values.body] }[mode] ?? [];
    const real = paths.map((path) => (path === undefined ? undefined : inRuns(path) ?? refuse(path)));
    const text = mode === 'head' ? (real[1] && readFileSync(real[1], 'utf8')) : real[0] && readFileSync(real[0], 'utf8');
    const issue = mode === 'answer' ? JSON.parse(text) : null;
    // A member's access is asked of the repository the approval is filed in, which only the issue's URL names.
    const [, host, named] = /^https:\/\/([^/]+)\/([^/]+\/[^/]+)\/issues\/\d+$/.exec(issue?.url ?? '') ?? [];
    const filedIn = REPO.test(named ?? '') ? named : undefined;
    // gh api asks github.com, or the host GH_HOST names: on another host the same owner/repo and login are other accounts.
    const gh = (process.env.GH_HOST || 'github.com').toLowerCase();
    let writes = writers(repo ?? filedIn, exec);
    if (mode === 'answer' && !filedIn) writes = () => { throw new Error('the file holds no issue url: it must be what gh issue view --json labels,comments,author,body,url printed'); };
    else if (mode === 'answer' && host.toLowerCase() !== gh) writes = () => { throw new Error(`the issue is on ${host}, and gh asks ${gh}: set GH_HOST for an approval on another host`); };
    // A changed body is checked as a new approval is, before anything is posted.
    if (mode === 'head' && text !== undefined) {
      if (real[0] === undefined) throw new Error('--body takes effect only with a note file: pass what changed');
      if (filedAs(text)?.subject.toLowerCase() !== `${first}#${third}`.toLowerCase()) throw new Error(`the --body text's What line does not name ${first}#${third}`);
    }
    if (mode === 'head' && (real[0] === undefined) !== (values.head === undefined)) throw new Error('a note file and --head <the head it describes> go together');
    if (values.head !== undefined && !SHA.test(values.head)) throw new Error(`no head as a 40-character commit id: ${values.head}`);
    const lacks = ['check', 'file'].includes(mode) || (mode === 'head' && text !== undefined) ? missing(text) : [];
    if (!lacks.length) {
      if (mode === 'card' || (mode === 'apply' && values.card !== undefined)) {
        if (mode === 'apply' && !/^[0-9a-f]{64}$/.test(values.card)) throw new Error(`--card takes the 64-character hash the card mode printed: ${values.card}`);
        if (mode === 'apply' && values.title === undefined) throw new Error('--card takes --title <the title the card mode printed> too, so the prompt shows it');
        // A cl: label would start, hold or plan the card where the owner's OK names only the start label.
        const named = (values.label ?? []).find((label) => !label || /^cl:/i.test(label));
        if (named !== undefined) throw new Error(`--label takes an issues.labels entry of the repository, no cl: label: ${JSON.stringify(named)}`);
        console.log(json(mode === 'card' ? card(first, second, exec) : approveCard(first, second, { expected: values.card, title: values.title, labels: values.label }, exec, start)));
        process.exitCode = 0;
      } else if (mode === 'apply' && (values.title !== undefined || values.label !== undefined)) {
        throw new Error('--title and --label go only with --card');
      } else if (mode === 'answer' || mode === 'apply') {
        const found = mode === 'answer' ? answer(issue, writes) : apply(first, second, exec, start);
        if (found) { console.log(json(found)); process.exitCode = 0; }
      } else if (mode === 'queue') {
        console.log(json(readQueue()));
        process.exitCode = 0;
      } else if (mode === 'find') {
        if (!GATE.test(second) || !SUBJECT(third)) throw new Error(`no gate and subject: ${second} ${third}`);
        const found = find(first, second, third, fourth, exec);
        console.log(json(found));
        if (found.length) process.exitCode = 0;
      } else if (mode === 'file') {
        console.log(json(file(text, second, values, exec, exec)));
        process.exitCode = 0;
      } else if (mode === 'repository') {
        // Ten minutes for a large repository; --no-upstream, as a fork's clone would otherwise make its parent gh's default repository there.
        console.log(json(addRepository(first, (repo, dir) => sh('.', 'gh', ['repo', 'clone', repo, dir, '--no-upstream'], 600_000))));
        process.exitCode = 0;
      } else if (mode === 'head') {
        const note = real[0] && readFileSync(real[0], 'utf8');
        if (note !== undefined && !note.trim()) throw new Error('the note file is empty: write what changed');
        const found = head(first, second, third, { note, expected: values.head, body: real[1], bodyText: text, dir: real[0] && dirname(real[0]) }, exec, writes);
        console.log(json(found));
        if (found.head === found.named) process.exitCode = 0;
      } else if (mode === 'check') process.exitCode = 0;
    }
    for (const name of lacks) {
      if (name === FRONT) say('remove the front matter: its labels go on the command line');
      else if (name === 'Recommended') say('missing, unfilled or not starting with the label of the first option row, such as (a): Recommended');
      else if (name === 'What') say('missing, unfilled or not starting with <gate> <subject>: as text.mts approval of cl-workflow writes it: What');
      else say(`missing, unfilled or still holding a <...> placeholder: ${name}`);
    }
    // In head, exit 1 is a moved head: a body that fails the check is an error.
    if (mode === 'head' && lacks.length) process.exitCode = 2;
  } catch (e) {
    say(e.message);
    // An answer that cannot be read is an error, not "no answer yet".
    if (mode !== 'check') process.exitCode = 2;
  }
}

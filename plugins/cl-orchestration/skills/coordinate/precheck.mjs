// Usage: node precheck.mjs --prompts <bot home>/prompts --orca <orca> --host <host lock folder> <project paths...>. The precheck of the project bot's pick sweep (setup-bots.md), <bot home> the home of cl-<project>, <orca> the absolute path of the Orca executable, each path a clone of one of the project's repositories. It starts and merges nothing.
// Exit 0 when a builder's build result in <bot home>/prompts is unread, for each run in <bot home>/prompts stalled while a pickable issue waits that kept.json does not list or whose issue is pickable again (stalled), for an issue to label for an auto-start, or when the top pickable issue would get a worker slot: the host limit with the fair share (host-capacity.mts) beside the Orca count (orca-count.mts), without a reservation, which saves the project's want for that issue. Else exit 1, its last stderr line the "host: ..." line, or "pick gate error: <why>" when it cannot count (Orca, the host lock or host.json). Each run writes <bot home>/state/gate.json (state.mjs gate). An issue that declined.json lists with the hash of its trusted thread now (trustedIssue) is skipped and named on stderr.
// It prints the pickable issues of all the paths as one list, a line "<path>: <owner/repo>#<n>" each, then " (<level>)" for a Priority issue field: by Priority (urgent, high, medium, low, then none), then oldest first by creation time.
// Then, for a policy with issues.autoStart, the auto-start candidates (candidates below) in the same order, a line "<path>: <owner/repo>#<n> auto-start <sha256> <YYYY-MM-DD>" each, the hash of its title and body and the UTC day for its auto-start.json entry, up to LIMITS.autoStarts per project and UTC day (state.mjs).
// node precheck.mjs --catch-up <clones...> --orca <orca> --host-limit <host lock folder> --project <project> --prompts <folder>... [--state <folder>]: the project bot's catch-up precheck (catch-up.mjs), <orca> the absolute path of the Orca executable.
// node precheck.mjs --event <owner/repo>#<n> --event-kind <kind> --state <folder> --orca <orca> <clone>, or --event-kind pr_merged without --event over several clones: the precheck of a pull request event rule or wake (catch-up.mjs).
// node precheck.mjs --host-limit <host lock folder> --orca <orca> --running <r> --project <project> --issue <owner/repo>#<n> --disk-floor <GB> [--model <model>] [--reserve <prompt file> --result <result file>] <prompts folders...>: the host limit before a project bot start (orca.md, Project bot starts), <orca> the absolute path of the Orca executable. It prints each unfinished run in the folders, of every project bot on the host, then a line "host: ..." with the limit, the fair share and the numbers behind them, and exits 0 when one more start fits beside the worker jobs (the unfinished runs and the Orca worker jobs it counts, workerJobs) and the fair share gives <project> the slot, 1 when not, 2 when it cannot count, hand-overs during 3 counts in a row included. The limit is measured (host-capacity.mts): the machine, the accounts' usage and host.json in the host lock folder decide it; <r> is the number of <project>'s Orca workers, at most the Orca count, <GB> the free disk floor, <model> the start's model, or codex for a Codex start. With --reserve it counts and, when the start fits, creates the prompt file, both while it holds the lock <host lock folder>/host-limit.lock, which every project bot on the host names alike; it counts again while a worker was handed to the Orca count after its count began.
// node precheck.mjs --hand-over <prompt file> --lock <folder>: deletes a fresh worker's prompt file under the lock once the Orca count shows that worker, and records when.
// Pickable: open, carries startLabel and every issues.labels entry, not labeled cl:needs-human (an owner question), cl:in-progress (a worker holds it) or cl:deferred (the owner parked it), named by no question that waits for the owner (approval.mjs waiting), its title and body still the text the newest Approved card comment of a trusted author pins where it has one (cardHolds; a changed card is named on stderr), written by a trusted author (the repository owner, a trustedAuthors login, or a member or collaborator with write access), not labeled for an auto-start of other text (its newest auto-start.json entry is labeled with another hash than its title and body give now), and no pull request for it: none merged or open in the repository with a head branch <type>/<number>-<slug> (an open one from a fork does not count, since anyone can open it).
// An issue that several of the given projects list starts in none of them: it is printed once on stderr, as "several projects: <owner/repo>#<number> (<paths>)".
// A path whose repository has GitHub issues off (hasIssuesEnabled false) lists none and is printed on stderr, as "<path>: issues-off: <owner/repo> has issues turned off: none of its issues is read"; the other paths go on.
// Unread: the prompt file of a builder run in round 0 (a build or plan from the spec, before its pull request) in the project bot's prompts folder whose result file holds text, which starts the run with no slot; the pick sweep deletes the prompt file once it read the result (bot-project.md, Pick and Start). Each is printed on stderr as "<folder>: <reason>".
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { CARD, cardHash, readQueue, waiting } from './approval.mjs';
import { errorLine, escaped, isMain, json, OTHER_LABELS, read, repoOf, sh } from './policy.mjs';
import { capacity, ISSUE, measure, PROJECT, reserved } from './host-capacity.mts';
import { orcaCount } from './orca-count.mts';
import { gate, LIMITS, processStart, refOf, unique } from './state.mjs';
import { byAgent } from './thread.mjs';

// MEMBER is any member of the owning organization and COLLABORATOR any invited collaborator: either may have only the Read role, so each counts only with write access.
const ASSOCIATED = ['MEMBER', 'COLLABORATOR'];

// writes(login): true when the login has write access to repo, as the REST API's legacy permission (maintain reads as write). exec(cmd, args) gives stdout or throws; a failed lookup throws, so nobody counts on a guess.
export const writers = (repo, exec) => {
  const known = new Map();
  return (login) => {
    if (typeof login !== 'string' || !/^[A-Za-z0-9_-]+$/.test(login)) return false;
    if (!known.has(login)) known.set(login, ['admin', 'write'].includes(JSON.parse(exec('gh', ['api', `repos/${repo}/collaborators/${login}/permission`])).permission));
    return known.get(login);
  };
};

// The trust decision for an issue or a comment of the REST API: its author is the repository owner, a trustedAuthors login, or a member or collaborator with write access.
export const trusts = (policy, writes) => {
  const trusted = new Set(policy.trustedAuthors ?? []);
  return (i) => i.author_association === 'OWNER' || trusted.has(i.user?.login) || (ASSOCIATED.includes(i.author_association) && writes(i.user?.login));
};

// Whether the author of an issue that gh issue list printed may ask a question: a trustedAuthors login or one with write access. gh prints an App as app/<slug>, which trustedAuthors names as <slug>[bot].
export const asks = (policy, writes) => (i) => {
  const login = i.author?.login?.replace(/^app\/(.+)$/, '$1[bot]');
  return (policy.trustedAuthors ?? []).includes(login) || writes(login);
};

// An issue with one of these waits for the owner, also after it gained the start label, is held by a worker or is parked.
const HELD = ['cl:needs-human', 'cl:in-progress', 'cl:deferred'];

// writes(login) is asked last, so only for an issue that is pickable otherwise. held: the numbers an open question waits on.
export function pickable(policy, issues, pulls, writes = () => false, held = new Set()) {
  if (!policy?.startLabel) return [];
  const labels = [policy.startLabel, ...(policy.issues?.labels ?? [])];
  return issues
    .filter((i) => !i.pull_request)
    .filter((i) => labels.every((label) => i.labels.some((l) => l.name.toLowerCase() === label.toLowerCase())))
    .filter((i) => !i.labels.some((l) => HELD.includes(l.name.toLowerCase())) && !held.has(i.number))
    .filter((i) => !pulls.some((p) => p.headRefName.includes(`/${i.number}-`)))
    .filter(trusts(policy, writes))
    .map((i) => i.number);
}

// Whether issue still holds the text its approval pinned (approval.mjs apply --card): true unless the newest comment "Approved card: sha256 <hex>" of a trusted author names another hash than its title and body give now. Only trusted comments count, so no other commenter holds a card back.
export function cardHolds(issue, comments, trusted) {
  const pinned = comments.filter((c) => typeof c.body === 'string' && CARD.test(c.body.trim()) && trusted(c))
    .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0)).at(-1);
  return !pinned || CARD.exec(pinned.body.trim())[1] === cardHash(issue.title, issue.body);
}

// The entries of <state>/auto-start.json (state.mjs), oldest first; a missing file holds none, and one that holds no list throws, so no decision is lost unseen.
function autoStartEntries(state) {
  let list;
  try { list = JSON.parse(readFileSync(join(state, 'auto-start.json'), 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw new Error(`auto-start.json is unreadable: ${e.message.split('\n')[0]}`);
  }
  if (!Array.isArray(list)) throw new Error('auto-start.json holds no list');
  return list;
}

// An auto-start.json entry: the <ref> in lower case (state.mjs append), the sha256 of the issue's title and body then (cardHash), the decision and its UTC day.
const ENTRY = /^([a-z0-9][a-z0-9-]*\/[a-z0-9._-]+#[1-9]\d*) ([0-9a-f]{64}) (labeled|declined) (\d{4}-\d{2}-\d{2})$/;
// [{ ref, hash, kind, day }] of entries; an entry of another form throws, so nothing is labeled or started on a guess.
function parsed(entries) {
  return entries.map((entry) => {
    const [, ref, hash, kind, day] = ENTRY.exec(typeof entry === 'string' ? entry : '') ?? [];
    if (!ref) throw new Error(`auto-start.json holds an entry that is no "<ref> <sha256> labeled|declined <YYYY-MM-DD>": ${JSON.stringify(entry)?.slice(0, 200)}`);
    return { ref, hash, kind, day };
  });
}
// The newest entry of each <ref>.
const newestOf = (all) => new Map(all.map((e) => [e.ref, e]));

// The numbers of repo's issues the pick sweep labeled for an auto-start whose title and body changed since: their newest entry is labeled with another hash. With issues.autoStart they wait for the sweep's next decision.
function relabel(repo, issues, entries) {
  const newest = newestOf(parsed(entries));
  return issues.filter((i) => { const e = newest.get(refOf(repo, i.number)); return e?.kind === 'labeled' && e.hash !== cardHash(i.title, i.body); }).map((i) => i.number);
}

// A goal card links its triage issue in such a line (bot-planner.md): it starts only on the owner's approval.
const TRIAGE = /^\s*Triage:/m;

// The issues of repo the pick sweep may label for an auto-start (bot-pick.md, Auto-start), [{ n, hash }] with the sha256 of each one's title and body (cardHash), for a policy with issues.autoStart. held: the numbers an open question waits on; entries: auto-start.json's, of which one of another form throws.
// One qualifies when it is an open issue, carries every issues.labels entry and no other CedarLoom label, no question holds it and no pull request exists for it, its body has no agent line and no Triage line, and its author is the repository owner or a member or collaborator with write access: a trustedAuthors login alone, a review bot among them, chooses no work.
// And either it lacks startLabel and no entry names its current hash, or it carries startLabel and its newest entry is labeled with another hash. A label the owner put on, after a decline too, is the owner's choice: no candidate.
export function candidates(policy, repo, issues, pulls, writes = () => false, held = new Set(), entries = []) {
  const all = parsed(entries), newest = newestOf(all);
  if (!policy?.startLabel || !policy.issues?.autoStart) return [];
  const has = (i, label) => i.labels.some((l) => l.name.toLowerCase() === label.toLowerCase());
  const chooses = trusts({ ...policy, trustedAuthors: [] }, writes);
  return issues
    .filter((i) => !i.pull_request && (policy.issues.labels ?? []).every((label) => has(i, label)) && !OTHER_LABELS.some((label) => has(i, label)))
    .filter((i) => !held.has(i.number) && !pulls.some((p) => p.headRefName.includes(`/${i.number}-`)))
    .filter((i) => !byAgent(i.body) && !TRIAGE.test(i.body ?? ''))
    .map((i) => ({ i, ref: refOf(repo, i.number), hash: cardHash(i.title, i.body) }))
    .filter(({ i, ref, hash }) => (has(i, policy.startLabel) ? newest.get(ref)?.kind === 'labeled' && newest.get(ref).hash !== hash : !all.some((e) => e.ref === ref && e.hash === hash)))
    .filter(({ i }) => chooses(i))
    .map(({ i, hash }) => ({ n: i.number, hash }));
}

// { issue, comments, kept, hash } of issue number of repo: kept are the comments trusted(comment) accepts, and hash the sha256 of the title, body and kept comments' text, so an untrusted comment never changes it. An issue that is a pull request, has an untrusted author or a card edited since its approval throws. run(cmd, args) gives stdout or throws.
export function trustedIssue(repo, number, trusted, run) {
  const issue = JSON.parse(run('gh', ['api', `repos/${repo}/issues/${number}`]));
  // The title and body are the issue author's: an untrusted author leaves nothing to start from.
  if (issue.pull_request) throw new Error(`${repo}#${number} is a pull request`);
  if (!trusted(issue)) throw new Error(`${repo}#${number} is not by a trusted author`);
  const comments = JSON.parse(run('gh', ['api', '--paginate', '--slurp', `repos/${repo}/issues/${number}/comments?per_page=100`])).flat();
  // The text read is the one approved: a card edited since its approval hands the worker nothing (approval.mjs apply --card).
  if (!cardHolds(issue, comments, trusted)) throw new Error(`${repo}#${number} is a card whose title and body are not the text its Approved card comment pins: it waits for a new OK`);
  const kept = comments.filter(trusted);
  const hash = createHash('sha256').update(JSON.stringify([issue.title, issue.body ?? '', ...kept.map((c) => c.body ?? '')])).digest('hex');
  return { issue, comments, kept, hash };
}

// gh resolves a bare `gh pr list` and {owner}/{repo} through an upstream remote or a set default; the policy came from origin, so origin's repository is named.
const originRepo = (dir, run, env = process.env) => repoOf(run(dir, 'git', ['remote', 'get-url', 'origin']).trim(), env);

// GitHub's Priority issue field, highest first; an issue without it, or with another option, comes after Low.
const PRIORITIES = ['urgent', 'high', 'medium', 'low'];
const rank = (option) => {
  const i = PRIORITIES.indexOf(option?.toLowerCase());
  return i < 0 ? PRIORITIES.length : i;
};

// { <number>: <option> }: the Priority issue field of each of the numbered issues of repo, read through GraphQL since the REST issue carries no issue fields. An API without issue fields (a schema error that names them) gives {}, so the order stays oldest first; any other failure throws. exec(cmd, args) gives stdout or throws.
export function priorities(repo, numbers, exec) {
  if (!numbers.length) return {};
  const [owner, name] = repo.split('/');
  const fields = 'issueFieldValues(first: 50) { nodes { ... on IssueFieldSingleSelectValue { name field { ... on IssueFieldSingleSelect { name } } } } }';
  const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${numbers.map((n) => `i${n}: issue(number: ${n}) { number ${fields} }`).join(' ')} } }`;
  let out;
  try { out = exec('gh', ['api', 'graphql', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`]); } catch (e) {
    // stderr, not the message, which quotes the query.
    if (/issueField/i.test(String(e.stderr ?? ''))) return {};
    throw e;
  }
  const found = {};
  for (const issue of Object.values(JSON.parse(out).data.repository)) {
    const value = (issue?.issueFieldValues?.nodes ?? []).find((v) => v.field?.name?.toLowerCase() === 'priority');
    if (value) found[issue.number] = value.name;
  }
  return found;
}

// gh issue list reads at most --limit issues and the first 100 comments of each (comments(first: 100) in https://github.com/cli/cli/blob/trunk/api/query_builder.go); gh issue view reads every comment (preloadIssueComments in https://github.com/cli/cli/blob/trunk/pkg/cmd/issue/view/http.go).
const ISSUES_LIMIT = 1000, COMMENTS_LIMIT = 100;

// { tracker, numbers, auto, day, labeled, priority, created }: the repository that holds the project's issues, the pickable ones, the auto-start candidates, now's UTC day and the count of its labeled entries in auto-start.json, the Priority field and creation times of both; no tracker is read without a startLabel.
export function picks(dir, run, env, queue, state, now = new Date()) {
  // Asked first, so an origin gh cannot list fails in its own words rather than as the reader's refusal of it; the issues are then listed in the repository the policy was read from.
  originRepo(dir, run, env);
  const { policy, errors, warnings = [], repo } = read(dir, run, env);
  // Thrown, so the command line names the project and why nothing starts there, as it does for a failed command.
  if (!policy) throw new Error(errors.map(errorLine).join('; '));
  if (!policy.startLabel) return { tracker: null, numbers: [], warnings };
  // gh lists no issue of a repository with issues off: the line names it, and the other projects go on.
  if (!JSON.parse(run(dir, 'gh', ['repo', 'view', repo, '--json', 'hasIssuesEnabled'])).hasIssuesEnabled) return { tracker: repo, numbers: [], warnings: [...warnings, { rule: 'issues-off', message: `${repo} has issues turned off: none of its issues is read` }] };
  const { autoStart } = policy.issues;
  if (autoStart && state === undefined) throw new Error('issues.autoStart needs --state, the project bot\'s state folder');
  const entries = state === undefined ? [] : autoStartEntries(state);
  const day = now.toISOString().slice(0, 10), labeled = parsed(entries).filter((e) => e.kind === 'labeled' && e.day === day).length;
  // With autoStart the candidates lack startLabel, so it is no filter there; pickable checks every label again.
  const labels = [...(autoStart ? [] : [policy.startLabel]), ...policy.issues.labels].map(encodeURIComponent).join(',');
  const issues = JSON.parse(run(dir, 'gh', ['api', '--paginate', '--slurp', `repos/${repo}/issues?state=open&per_page=100${labels && `&labels=${labels}`}`])).flat();
  const pulls = JSON.parse(run(dir, 'gh', ['pr', 'list', '-R', repo, '--state', 'all', '--limit', '1000', '--json', 'headRefName,state,isCrossRepository']))
    .filter((p) => p.state === 'MERGED' || (p.state !== 'CLOSED' && !p.isCrossRepository));
  const writes = writers(repo, (cmd, args) => run(dir, cmd, args));
  // A list at its limit may leave out a question, and a missing question would release its issue, so nothing starts.
  const listed = (...filter) => {
    const found = JSON.parse(run(dir, 'gh', ['issue', 'list', '-R', repo, ...filter, '--state', 'open', '--limit', String(ISSUES_LIMIT), '--json', 'number,labels,comments,author,body']));
    if (found.length >= ISSUES_LIMIT) throw new Error(`gh issue list ${filter.join(' ')} returned its limit of ${ISSUES_LIMIT} issues: a question past it may hold an issue`);
    return found;
  };
  // An answered question has lost cl:needs-human, and a new one may not be in the search index yet: both lists count.
  // Only a trusted author's question holds an issue back: anyone can open an issue that names one.
  // A question at gh issue list's comment limit is read again with all its comments, so an answer or a Head comment past them counts.
  const asked = [...listed('--label', 'cl:needs-human'), ...listed('--search', `"Issue: ${repo}#" in:body`)].filter(asks(policy, writes))
    .map((i) => (i.comments.length >= COMMENTS_LIMIT ? JSON.parse(run(dir, 'gh', ['issue', 'view', String(i.number), '-R', repo, '--json', 'number,labels,comments,author,body'])) : i));
  const held = waiting(repo, asked, queue(), writes);
  // An answer that names no single option row holds its issue too: the line says why it is not picked.
  const said = [...held].sort((a, b) => a - b).map((n) => ({ rule: 'question', message: `a question without an answer that releases it holds ${repo}#${n}` }));
  // A card edited after its approval waits for a new OK, which posts a new hash; an issue the REST API counts no comments on pins nothing.
  const trusted = trusts(policy, writes);
  const holds = (n) => { const i = issues.find((found) => found.number === n); return i.comments === 0 || cardHolds(i, JSON.parse(run(dir, 'gh', ['api', '--paginate', '--slurp', `repos/${repo}/issues/${n}/comments?per_page=100`])).flat(), trusted); };
  const waits = new Set([...held, ...(autoStart ? relabel(repo, issues, entries) : [])]);
  const [numbers, changed] = pickable(policy, issues, pulls, writes, waits).reduce(([kept, out], n) => (holds(n) ? [[...kept, n], out] : [kept, [...out, n]]), [[], []]);
  const edited = changed.map((n) => ({ rule: 'card', message: `the card ${repo}#${n} changed after its approval: its title and body no longer give the hash of its Approved card comment, so it waits for a new OK` }));
  const auto = candidates(policy, repo, issues, pulls, writes, held, entries);
  const shown = [...numbers, ...auto.map(({ n }) => n)];
  const created = Object.fromEntries(issues.filter((i) => shown.includes(i.number)).map((i) => [i.number, i.created_at]));
  return { tracker: repo, numbers, auto, day, labeled, priority: priorities(repo, shown, (cmd, args) => run(dir, cmd, args)), created, warnings: [...warnings, ...said, ...edited] };
}

// queue() lists the local questions as approval.mjs queue does; state is the --state folder.
export const check = (dir, run = sh, env = process.env, queue = readQueue, state) => picks(dir, run, env, queue, state).numbers;

// A label per project does not make the labels distinct: an issue listed for two projects would get a worker in each. lists: [{ dir, tracker, numbers }]; shared: [{ tracker, number, dirs }].
export function distinct(lists) {
  const key = (tracker, number) => `${tracker.toLowerCase()}#${number}`;
  const seen = new Map();
  for (const { dir, tracker, numbers } of lists) for (const number of numbers) {
    const had = seen.get(key(tracker, number));
    seen.set(key(tracker, number), { tracker: had?.tracker ?? tracker, number, dirs: [...(had?.dirs ?? []), dir] });
  }
  const shared = [...seen.values()].filter(({ dirs }) => dirs.length > 1);
  const gone = new Set(shared.map(({ tracker, number }) => key(tracker, number)));
  return { lists: lists.map((list) => ({ ...list, numbers: list.numbers.filter((number) => !gone.has(key(list.tracker, number))) })), shared };
}

// A run prompt file name, <owner>+<repo>+<n>-<role>-<round>-<run id>-<k>.md in lower case, maintain for <n> of a maintain run (bot-project.md, Start), and the line that names its result file: the last one, since the spec before it may hold such a line.
const PROMPT = /^[a-z0-9][a-z0-9-]*\+[a-z0-9._-]+\+(?:[1-9]\d*|maintain)-(builder|reviewer|maintain)-(\d+)-\d{8}T\d{6}Z-[0-9a-f]{6}-[1-9]\d*\.md$/;
const RESULT_LINE = /^Result file: (.+)$/gm;

// shortcut: a fixed window of four ticks, since stallMinutes is read per project only after the precheck. Past it, a file the precheck cannot check is no longer named every tick.
const CANNOT_CHECK_MS = 60 * 60_000;
const UNREAD_RESULT = 'the builder result is unread';

// Milliseconds since file changed; one that stat cannot read counts as new, so it stays named.
function age(file, now) {
  try { return now - statSync(file).mtimeMs; } catch { return 0; }
}

// The reasons that the round 0 builder runs of folder have an unread result, each ending UNREAD_RESULT. Beside them it names a missing or unreadable folder, and a file that cannot be read or checked while it or its result file changed within CANNOT_CHECK_MS, so a person sees it; only an unread result starts the pick sweep. An empty result file is a write not done, like a missing one. Reviewer results and the builder's fix rounds are read through their state files (catch-up.mjs, condition 7).
export function unread(folder, now = Date.now()) {
  let names;
  try { names = readdirSync(folder); } catch (e) { return [e.code === 'ENOENT' ? 'the folder does not exist' : `the folder is unreadable (${e.code})`]; }
  const found = [];
  for (const name of names.filter((n) => !n.startsWith('.')).sort()) {
    const cannot = (reason, ...files) => { if ([join(folder, name), ...files].some((f) => age(f, now) < CANNOT_CHECK_MS)) found.push(reason); };
    const [, role, round] = PROMPT.exec(name) ?? [];
    if (!role) { cannot(`${name} is no run prompt file`); continue; }
    if (role !== 'builder' || round !== '0') continue;
    let file;
    try { file = [...readFileSync(join(folder, name), 'utf8').matchAll(RESULT_LINE)].at(-1)?.[1]; } catch (e) { cannot(`${name} is unreadable (${e.code})`); continue; }
    if (!file || !isAbsolute(file)) { cannot(`${name} names no absolute result file`); continue; }
    let stat;
    try { stat = statSync(file); } catch (e) { if (e.code !== 'ENOENT') cannot(`${name}: its result file is unreadable (${e.code})`); continue; }
    if (!stat.isFile()) cannot(`${name}: its result file is no file`, file);
    else if (stat.size) found.push(`${name}: ${UNREAD_RESULT}`);
  }
  return found;
}

// The unfinished runs of the project bots whose prompts folders are given, as "<folder>/<name>": each prompt file whose result file holds no text. A prompt file whose result line is missing counts too, so a start waits until the pick sweep reports it; a file or folder that cannot be read throws.
export function unfinished(folders) {
  const found = [];
  for (const folder of folders) for (const name of readdirSync(folder).filter((n) => PROMPT.test(n)).sort()) {
    const file = [...readFileSync(join(folder, name), 'utf8').matchAll(RESULT_LINE)].at(-1)?.[1];
    let done = false;
    if (file && isAbsolute(file)) try { const stat = statSync(file); done = stat.isFile() && stat.size > 0; } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (!done) found.push(join(folder, name));
  }
  return found;
}

// shortcut: one worker-list call per run, grows with the run count; upgrade when Orca lists in-progress workers across runs in one call.
// The worker jobs Orca runs on the host (orca.md, Host limit): the rows of every run whose outcome is in_progress and whose terminal one `terminal list` lists, as a released worker's terminal is closed. Agent sessions without such a row take no slot.
// orca(args) runs Orca with args and gives what it printed, or throws. Output of another form, a cursor read before or a terminal list Orca cut throws: nothing is counted from a part.
export function workerJobs(orca) {
  const result = (args, key) => {
    const page = JSON.parse(orca(args));
    const found = page?.ok === true ? page.result : undefined;
    if (!Array.isArray(found?.[key])) throw new Error(`orca ${args.slice(0, 2).join(' ')} printed no ${key}`);
    return found;
  };
  const all = (args, key) => {
    const rows = [], cursors = new Set();
    for (let cursor; ;) {
      const found = result([...args, '--json', '--limit', '100', ...(cursor === undefined ? [] : ['--cursor', cursor])], key);
      rows.push(...found[key]);
      if (found.nextCursor === undefined || found.nextCursor === null) return rows;
      if (typeof found.nextCursor !== 'string' || cursors.has(found.nextCursor)) throw new Error(`orca ${args.slice(0, 2).join(' ')} printed no next cursor that was not read before`);
      cursors.add(cursor = found.nextCursor);
    }
  };
  const runs = all(['orchestration', 'run-list'], 'runs');
  if (!runs.every((r) => typeof r?.id === 'string')) throw new Error('orca orchestration run-list printed a run without an id');
  const rows = runs.flatMap((r) => all(['orchestration', 'worker-list', '--run', r.id], 'workers')).filter((w) => w?.outcome === 'in_progress' && typeof w.terminal === 'string');
  // Read after the rows, so a terminal closed meanwhile leaves its worker uncounted, as released.
  const listed = result(['terminal', 'list', '--json', '--limit', '1000'], 'terminals');
  if (listed.truncated !== false) throw new Error('orca terminal list printed part of the terminals');
  const handles = new Set(listed.terminals.map((t) => t?.handle));
  return rows.filter((w) => handles.has(w.terminal)).length;
}

// { fits, line } of the host limit for project's issue without a reservation, as the catch-up sweep asks before a run that starts a worker (catch-up.mjs): working counts the unfinished runs of prompts and the worker jobs orca(args) reads, running none, as the run's own start passes the limit with its reservation. read gives the machine readings (host-capacity.mts).
export function hostRoom({ folder, project, prompts, issue, diskFloor, orca }, read = undefined) {
  const measured = measure(folder, read);
  return capacity({ folder, working: unfinished(prompts).length + workerJobs(orca), diskFloor, model: null, project, issue, running: 0, wants: false }, measured);
}

// The names of the unfinished runs of folder past stallMs: they hold the project's slots until the pick sweep reports and deletes them (bot-project.md, Pick).
export function stalled(folder, stallMs, now = Date.now()) {
  return unfinished([folder]).filter((file) => age(file, now) >= stallMs).map((file) => basename(file));
}

// { host, orca, running, project, issue, diskFloor, model, folders, reserve, result, lock } of the --host-limit command line; a count that is no whole number, or a host lock folder or Orca executable that is no absolute path, fails, so a typo never lifts the limit.
export function hostArgs(argv) {
  const options = { 'host-limit': { type: 'string' }, orca: { type: 'string' }, running: { type: 'string' }, project: { type: 'string' }, issue: { type: 'string' }, 'disk-floor': { type: 'string' }, model: { type: 'string' }, reserve: { type: 'string' }, result: { type: 'string' } };
  const { values, positionals } = parseArgs({ args: argv, options, allowPositionals: true });
  const [running, diskFloor] = [values.running, values['disk-floor']].map((v) => (/^\d+$/.test(v ?? '') ? Number(v) : NaN));
  const { 'host-limit': host, orca, project, issue, model, reserve, result } = values;
  const given = [reserve, result].filter((v) => v !== undefined).length;
  // By its file, never a bare name (docs/agents/git-and-processes.md).
  if (!isAbsolute(host ?? '') || !isAbsolute(orca ?? '') || Number.isNaN(running) || !PROJECT.test(project ?? '') || !ISSUE.test(issue ?? '') || Number.isNaN(diskFloor) || !(model === undefined || /^[a-z][a-z0-9.-]*$/.test(model)) || given === 1) throw new Error('usage: node precheck.mjs --host-limit <absolute host lock folder> --orca <absolute path of the Orca executable> --running <r> --project <project> --issue <owner/repo>#<n> --disk-floor <GB> [--model <model>] [--reserve <prompt file> --result <result file>] <prompts folders...>');
  if (given && (!PROMPT.test(basename(reserve)) || !positionals.some((f) => resolve(f) === resolve(dirname(reserve))) || !isAbsolute(result))) throw new Error('--reserve names no run prompt file in a given folder, or --result no absolute path');
  return { host, orca, running, project, issue, diskFloor: diskFloor * 2 ** 30, model: model ?? null, folders: positionals, reserve, result, lock: join(host, 'host-limit.lock') };
}

// { prompt, lock } of the --hand-over command line.
export function handOverArgs(argv) {
  const { values } = parseArgs({ args: argv, options: { 'hand-over': { type: 'string' }, lock: { type: 'string' } } });
  const { 'hand-over': prompt, lock } = values;
  if (!PROMPT.test(basename(prompt ?? '')) || !isAbsolute(prompt) || !isAbsolute(lock ?? '')) throw new Error('usage: node precheck.mjs --hand-over <absolute prompt file> --lock <absolute folder>');
  return { prompt, lock };
}

// The host-wide lock of the count and the reservation, so one start at a time counts and creates its prompt file: a folder that holds one file named by its holder's token, which holds the holder's { pid, start }. A start takes it by renaming a folder of its own onto the path, which fails while a holder's folder is there, since a rename replaces only an empty folder. Nothing moves a holder's folder, so the path is never free while the lock is held.
const LOCK_STALE_MS = 30_000, LOCK_WAIT_MS = 10_000;
const own = (lock, token) => `${lock}-new-${token}`;

// A new token, its folder beside lock holding its token file. The folder that holds the lock is made on first use, so no bot home needs to hold it.
export function lockToken(lock) {
  const token = unique();
  mkdirSync(own(lock, token), { recursive: true });
  writeFileSync(join(own(lock, token), token), JSON.stringify({ pid: process.pid, start: processStart(process.pid) ?? null }));
  return token;
}

// A token file's holder, or null when it is gone or holds none; another read error throws, so it never frees a live holder's lock.
const holderIn = (file) => {
  let h;
  try { h = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { if (e instanceof SyntaxError || e.code === 'ENOENT') return null; throw e; }
  return Number.isInteger(h?.pid) && h.pid > 0 && (typeof h.start === 'string' || h.start === null) ? h : null;
};
// Gone: no process has the holder's id, or one with another start time; one the caller may not see (EPERM) or whose start time either side could not read is alive, as for state.mjs's write lock.
const gone = ({ pid, start }) => {
  try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') return true; if (e.code !== 'EPERM') throw e; }
  const now = processStart(pid);
  return typeof now === 'string' && typeof start === 'string' && now !== start;
};

// One try to take lock with token: true when taken. A token file whose holder is gone was left by a run that died holding the lock, and one without a readable holder counts as that once older than LOCK_STALE_MS: removing that very file empties the folder for the next try, and of two starts that saw it, one removes it and neither touches a lock taken since. A live holder keeps the lock however long it pauses, so no second start counts before its reservation is written.
export function tryLock(lock, token, now) {
  // A waiting start renews its token file at each try, so sweep() removes only a dead start's folder.
  const at = new Date(now());
  utimesSync(join(own(lock, token), token), at, at);
  try { renameSync(own(lock, token), lock); return true; } catch (e) { if (e.code !== 'ENOTEMPTY' && e.code !== 'EEXIST') throw e; }
  let names = [];
  try { names = readdirSync(lock); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  for (const name of names) {
    const file = join(lock, name), holder = holderIn(file);
    try { if (holder ? gone(holder) : now() - statSync(file).mtimeMs > LOCK_STALE_MS) unlinkSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  return false;
}

// Frees the lock taken with token: its token file, then the folder, which stays when another start took the lock after its token file was removed.
export function unlock(lock, token) {
  try { unlinkSync(join(lock, token)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  try { rmdirSync(lock); } catch (e) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e; }
}

// A start that died before it took the lock left its own folder beside it. A waiting start renews its token file at every try, so a folder whose token file (without one, the folder) aged past LOCK_STALE_MS is a dead start's.
function sweep(lock, now) {
  const dir = dirname(lock), prefix = `${basename(lock)}-new-`;
  for (const name of readdirSync(dir).filter((n) => n.startsWith(prefix))) {
    const folder = join(dir, name);
    let at;
    try { at = statSync(join(folder, name.slice(prefix.length))).mtimeMs; } catch (e) { if (e.code !== 'ENOENT') throw e; }
    try { at ??= statSync(folder).mtimeMs; } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    if (now() - at > LOCK_STALE_MS) rmSync(folder, { recursive: true, force: true });
  }
}

function locked(lock, now, fn) {
  const token = lockToken(lock), until = now() + LOCK_WAIT_MS;
  try {
    while (!tryLock(lock, token, now)) {
      if (now() > until) throw new Error(`the host limit lock ${lock} is held`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  } catch (e) { rmSync(own(lock, token), { recursive: true, force: true }); throw e; }
  try {
    sweep(lock, now);
    return fn();
  } finally { unlock(lock, token); }
}

// Each hand-over leaves an empty file beside the lock named by its time, <lock>-handed-<ms>-<token>, before its prompt file goes. A record is only made or removed for an older one, never replaced, so the newest time never moves back.
function handed(lock) {
  const prefix = `${basename(lock)}-handed-`;
  return readdirSync(dirname(lock)).filter((n) => n.startsWith(prefix)).map((name) => {
    const at = Number(name.slice(prefix.length).split('-')[0]);
    if (!Number.isSafeInteger(at)) throw new Error(`${name} names no hand-over time`);
    return { name, at };
  });
}
// The newest hand-over time, null before the first.
const handedAt = (lock) => handed(lock).reduce((newest, { at }) => Math.max(newest ?? at, at), null);

// A fresh worker's prompt file counts it until the Orca count shows it: the time is recorded before the file goes, both under the lock, so a start whose Orca count began before counts again (reserveStart). Older records go.
export function handOver({ prompt, lock }, now = Date.now) {
  return locked(lock, now, () => {
    const dir = dirname(lock), at = now();
    writeFileSync(join(dir, `${basename(lock)}-handed-${at}-${unique()}`), '', { flag: 'wx' });
    for (const record of handed(lock)) if (record.at < at) rmSync(join(dir, record.name), { force: true });
    rmSync(prompt, { force: true });
  });
}

// The counts a start tries before it gives up while hand-overs keep landing during its Orca count.
const COUNTS = 3;

// { runs, input }: the unfinished runs of folders and the capacity() input of a start beside the Orca count of working and running, which adds those runs, and to running those of own, the project's prompts folder.
function counted({ host, working, running, project, issue, diskFloor, model, folders, own, wants }) {
  const runs = unfinished(folders);
  return { runs, input: { folder: host, working: working + runs.length, diskFloor, model, project, issue, running: running + (own === undefined ? 0 : unfinished([own]).length), wants } };
}

// { runs, fits, line }: with reserve, the count and the placeholder prompt file (its result line only) are one step under the lock, so starts at the same time never pass the limit; the project bot then writes the prompt into that file, which counts as unfinished meanwhile.
// The Orca count takes seconds, so it comes before the lock: a worker handed over since that count began may be in neither that count nor the folders, so the start counts again, and fails after COUNTS counts.
// The machine and usage readings take seconds too, so they come before the lock (read gives them, host-capacity.mts); capacity() decides and gives the host line, and only a reserved start is charged to memory. The project's running workers are its Orca ones, at most the Orca count, plus the unfinished runs of its own prompts folder, the folder of reserve. run(cwd, cmd, args) runs Orca and gives what it printed, or throws.
export function reserveStart({ host, orca, running, project, issue, diskFloor, model, folders, reserve, lock, result }, now = Date.now, read = undefined, run = sh) {
  const measured = measure(host, read);
  const jobs = () => workerJobs((args) => run(undefined, orca, args));
  const count = (orcaJobs) => {
    const { runs, input } = counted({ host, working: orcaJobs, running: Math.min(running, orcaJobs), project, issue, diskFloor, model, folders, own: reserve === undefined ? undefined : dirname(reserve), wants: reserve !== undefined });
    const { fits, line } = capacity(input, measured, now);
    return { runs, fits, line };
  };
  if (reserve === undefined) return count(jobs());
  for (let tries = 0; tries < COUNTS; tries++) {
    const began = now(), orcaJobs = jobs();
    const got = locked(lock, now, () => {
      const at = handedAt(lock);
      if (at !== null && at >= began) return null;
      const counted = count(orcaJobs);
      if (counted.fits) { writeFileSync(reserve, `Result file: ${result}\n`, { flag: 'wx' }); reserved(host, now(), project, issue); }
      return counted;
    });
    if (got) return got;
  }
  throw new Error(`a worker was handed to the Orca count during each of ${COUNTS} counts`);
}

// What the --host-limit command line prints and its exit code: { out, err, code }. run runs Orca as reserveStart says.
export function hostLimit(argv, now = Date.now, read = undefined, run = sh) {
  let got;
  try { got = reserveStart(hostArgs(argv), now, read, run); } catch (e) { return { out: [], err: [escaped(e.message.split('\n')[0])], code: 2 }; }
  return { out: [...got.runs, got.line].map((line) => escaped(line)), err: [], code: got.fits ? 0 : 1 };
}

// What the command line prints and its exit code: { out, err, code }. pick(dir) gives a project's { tracker, numbers, auto, day, labeled, priority, created, warnings } (picks) or throws why nothing starts there; results are the lines on unread results, each of which starts the run.
export function report(dirs, pick, results = []) {
  const found = [], err = [];
  for (const dir of dirs) {
    try {
      const { warnings = [], ...list } = pick(dir);
      found.push({ dir, ...list });
      for (const warning of warnings) err.push(`${dir}: ${errorLine(warning)}`);
    } catch (e) { err.push(`${dir}: ${e.message.split('\n')[0]}`); }
  }
  const { lists, shared } = distinct(found);
  for (const { tracker, number, dirs: listing } of shared) err.push(`several projects: ${tracker}#${number} (${listing.join(', ')})`);
  err.push(...results);
  // Each issue with a level is followed by it from PRIORITIES, never the field's own text.
  const level = (option) => (rank(option) < PRIORITIES.length ? ` (${PRIORITIES[rank(option)]})` : '');
  const out = queueOf(lists).map(({ dir, tracker, n, option }) => `${dir}: ${tracker}#${n}${level(option)}`);
  // The auto-start candidates, one cap for the project across its repositories: what LIMITS.autoStarts leaves after the day's labeled entries, in pick order.
  const autos = distinct(found.map(({ dir, tracker, auto = [] }) => ({ dir, tracker, numbers: auto.map(({ n }) => n) })));
  for (const { tracker, number, dirs: listing } of autos.shared) err.push(`several projects: ${tracker}#${number} (${listing.join(', ')})`);
  const room = Math.max(0, LIMITS.autoStarts - Math.max(0, ...found.map(({ labeled = 0 }) => labeled)));
  const starts = byQueue(autos.lists.flatMap(({ numbers }, i) => (found[i].auto ?? []).filter(({ n }) => numbers.includes(n)).map(({ n, hash }) => ({ ...row(found[i], n), hash, day: found[i].day }))));
  out.push(...starts.slice(0, room).map(({ dir, tracker, n, hash, day }) => `${dir}: ${tracker}#${n} auto-start ${hash} ${day}`));
  return { out: out.map((line) => escaped(line)), err: err.map((line) => escaped(line)), code: out.length || results.length ? 0 : 1 };
}

// One queue across the projects' lists, [{ dir, tracker, n, option }]: by Priority, then oldest first.
function queueOf(lists) {
  return byQueue(lists.flatMap((list) => list.numbers.map((n) => row(list, n))));
}
const row = ({ dir, tracker, priority = {}, created = {} }, n) => ({ dir, tracker, n, option: priority[n], at: Date.parse(created[n]) });
const byQueue = (rows) => rows.sort((a, b) => rank(a.option) - rank(b.option) || a.at - b.at);

const PICK_USAGE = 'usage: node precheck.mjs --prompts <absolute folder of cl-<project>> --orca <absolute Orca executable> --host <absolute host lock folder> <project paths...>';

// { dirs, prompts, orca, host, home, project, state } of the pick command line: prompts is <bot home>/prompts of the project bot cl-<project>, which names the project; another option, a path that is no absolute one or no project path fails.
export function argsOf(argv) {
  const { values, positionals } = parseArgs({ args: argv, options: { prompts: { type: 'string' }, orca: { type: 'string' }, host: { type: 'string' } }, allowPositionals: true });
  const { prompts, orca, host } = values;
  const named = projectHome(prompts);
  if (!named || ![orca, host].every((path) => isAbsolute(path ?? '')) || !positionals.length) throw new Error(PICK_USAGE);
  return { dirs: positionals, prompts, orca, host, ...named, state: join(named.home, 'state') };
}

// { home, project } when prompts is the absolute <bot home>/prompts of a project bot cl-<project>, else null.
function projectHome(prompts) {
  if (typeof prompts !== 'string' || !isAbsolute(prompts) || basename(prompts) !== 'prompts') return null;
  const home = dirname(prompts), project = /^cl-(.+)$/.exec(basename(home))?.[1];
  // cleanup is the cleanup bot's name, never a project's.
  return PROJECT.test(project ?? '') && project !== 'cleanup' ? { home, project } : null;
}

// Orca's --precheck-timeout is set above this, so the precheck answers before Orca skips the run.
const LIMIT = 90_000, MARGIN = 5_000;

// declined.json as a Map of <ref> to the hashes a pick run declined it at; a missing file declines none, an unreadable one throws.
function declinedIn(state) {
  let list;
  try { list = JSON.parse(readFileSync(join(state, 'declined.json'), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return new Map(); throw new Error(`declined.json is unreadable (${e.code ?? 'no JSON'})`); }
  if (!Array.isArray(list) || !list.every((entry) => typeof entry === 'string')) throw new Error('declined.json holds no list of lines');
  const found = new Map();
  for (const [ref, hash] of list.map((entry) => entry.split(' '))) found.set(ref, new Set([...(found.get(ref) ?? []), hash]));
  return found;
}

// kept.json as a Set of the prompt files a pick run keeps for the owner; a missing file keeps none, an unreadable one throws, so a kept run never starts a session every tick.
// shortcut: a name stays after its prompt file is gone, harmless as names are unique; prune kept.json if it grows to hundreds of lines.
function keptIn(state) {
  let list;
  try { list = JSON.parse(readFileSync(join(state, 'kept.json'), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return new Set(); throw new Error(`kept.json is unreadable (${e.code ?? 'no JSON'})`); }
  if (!Array.isArray(list) || !list.every((entry) => typeof entry === 'string')) throw new Error('kept.json holds no list of lines');
  // stalled() gives bare names; an entry recorded as a path still matches.
  return new Set(list.map((entry) => basename(entry)));
}

// pick(dir) without the issues a pick run declined whose trusted thread still gives the hash it recorded, each named in a warning. Only a listed number is looked up, with the project's policy read once; a failed lookup keeps the issue and names why.
function undeclined(pick, declined, run, env) {
  return (dir) => {
    const list = pick(dir);
    const listed = list.tracker ? list.numbers.filter((n) => declined.has(refOf(list.tracker, n))) : [];
    if (!listed.length) return list;
    const warnings = [...(list.warnings ?? [])], drop = new Set();
    const { policy, errors } = read(dir, run, env);
    const trusted = policy && trusts(policy, writers(list.tracker, (cmd, args) => run(dir, cmd, args)));
    for (const n of listed) {
      const ref = refOf(list.tracker, n);
      try {
        if (!trusted) throw new Error(errors.map(errorLine).join('; '));
        if (!declined.get(ref).has(trustedIssue(list.tracker, n, trusted, (cmd, args) => run(dir, cmd, args)).hash)) continue;
        drop.add(n);
        warnings.push({ rule: 'declined', message: `${ref} unchanged since a pick run declined it` });
      } catch (e) { warnings.push({ rule: 'declined', message: `${ref} not checked, so it stays: ${e.message.split('\n')[0]}` }); }
    }
    return { ...list, numbers: list.numbers.filter((n) => !drop.has(n)), warnings };
  };
}

// The prompts folders of the project bots `orca bot list` names, each <name>/prompts beside home that exists, and the project's own.
function promptsFolders(orca, home, prompts, run) {
  const listed = JSON.parse(run(home, orca, ['bot', 'list', '--json']));
  if (listed?.ok !== true || !Array.isArray(listed.result?.bots) || !listed.result.bots.every((b) => typeof b?.name === 'string')) throw new Error('orca bot list printed no bots');
  const folders = listed.result.bots.map((b) => b.name).filter((name) => basename(name) === name && PROJECT.test(name)).map((name) => join(dirname(home), name, 'prompts'));
  return [...new Set([prompts, ...folders.filter((folder) => existsSync(folder))])];
}

// The pick sweep's precheck: { out, err, code }. out is the issue list (report); exit 0 when a round 0 builder result is unread, for each run stalled past the top issue's stallMinutes while an issue waits that kept.json does not list or whose issue is pickable again, or when the top issue would get a host slot under the fair share (orca.md, Host limit), which saves the project's want for it; else 1. A count that fails ends stderr with "pick gate error: <why>". Each run writes gate.json (state.mjs gate).
// run(cwd, cmd, args, timeout) gives stdout or throws; pick(dir, run) gives a project's list as picks() does; readings measure the machine (host-capacity.mts).
export function pickSweep(argv, { run = sh, env = process.env, now = Date.now, readings = undefined, pick = (dir, timed, state) => picks(dir, timed, env, readQueue, state) } = {}) {
  let args;
  try { args = argsOf(argv); } catch (e) {
    const err = [];
    // A home that names its project still records the error, so a broken automation shows in gate.json.
    const named = projectHome(parseArgs({ args: argv, options: { prompts: { type: 'string' } }, strict: false, allowPositionals: true }).values.prompts);
    if (named) try { gate(join(named.home, 'state'), new Date(now()), 'error', e.message); } catch (w) { err.push(`gate.json not written: ${w.message.split('\n')[0]}`); }
    return { out: [], err: [...err, escaped(`pick gate error: ${e.message.split('\n')[0]}`)], code: 1 };
  }
  const { dirs, prompts, orca, host, home, project, state } = args;
  const deadline = now() + LIMIT - MARGIN;
  const timed = (cwd, cmd, cmdArgs) => {
    const left = deadline - now();
    if (left <= 0) throw new Error('the 90-second limit nears');
    return run(cwd, cmd, cmdArgs, left);
  };
  const before = [];
  let declined = new Map();
  try { declined = declinedIn(state); } catch (e) { before.push(`${state}: ${e.message}, so no declined issue is skipped`); }
  const seen = [], failed = [];
  const listed = undeclined((dir) => pick(dir, timed, state), declined, timed, env);
  const named = unread(prompts, now()).map((reason) => `${prompts}: ${reason}`);
  // A prompt file name holds no ": ", so only an unread result ends with this.
  const results = named.filter((line) => line.endsWith(`: ${UNREAD_RESULT}`));
  before.push(...named.filter((line) => !results.includes(line)));
  const got = report(dirs, (dir) => {
    try { const list = listed(dir); seen.push({ dir, ...list }); return list; } catch (e) { failed.push(`${dir}: ${e.message.split('\n')[0]}`); throw e; }
  }, results);
  const done = (result, code, last, error) => {
    const err = [...before.map((line) => escaped(line)), ...got.err];
    try { gate(state, new Date(now()), result, error); } catch (e) { err.push(escaped(`gate.json not written: ${e.message.split('\n')[0]}`)); }
    return { out: got.out, err: [...err, ...(last === undefined ? [] : [escaped(last)])], code };
  };
  if (results.length) return done('unread', 0);
  // Labeling for an auto-start takes no worker slot.
  if (got.out.some((line) => / auto-start [0-9a-f]{64} /.test(line))) return done('auto-start', 0);
  const top = queueOf(distinct(seen).lists)[0];
  if (!top) return failed.length ? done('error', 1, `pick gate error: ${failed[0]}`, failed[0]) : done('no issue', 1);
  try {
    const { policy, errors } = read(top.dir, timed, env);
    if (!policy) throw new Error(errors.map(errorLine).join('; '));
    // shortcut: the top issue's stallMinutes stands for every run of the project; a run whose repository sets a longer one starts the sweep each tick until it stalls by that; read stallMinutes per run if that recurs.
    const late = stalled(prompts, policy.stallMinutes * 60_000, now());
    // A stalled run starts the sweep each tick until the pick run deletes it or keeps it for the owner (cl:in-progress), so a crashed sweep never leaves it holding a slot.
    const kept = late.length ? keptIn(state) : new Set();
    // A kept run whose issue is pickable again lost cl:in-progress, so it starts the sweep, which deletes it and frees its slot.
    // shortcut: a kept run whose issue is closed or never pickable again, and a kept fix or re-check run (named by its pull request), hold their slot until the owner deletes the prompt file (run-files.md, Kept runs); read the issue's labels here if that recurs.
    const released = new Set(seen.flatMap(({ tracker, numbers }) => (tracker ? numbers.map((n) => `${tracker.toLowerCase().replace('/', '+')}+${n}`) : [])));
    const fresh = late.filter((name) => !kept.has(name) || released.has(name.match(/^[^+]+\+[^+]+\+\d+/)?.[0]));
    if (fresh.length) { before.push(...fresh.map((name) => `${prompts}: ${name}: the run is stalled`)); return done('stalled', 0); }
    const { working, running } = orcaCount(orca, dirs, timed);
    const folders = promptsFolders(orca, home, prompts, timed);
    const measured = measure(host, readings);
    // measure() notes an invalid host.json and goes on with none: the gate cannot count without it.
    if (measured.config === null) throw new Error(measured.notes[0] ?? 'host.json is invalid');
    // shortcut: the gate checks usage for the agent's default model, since the spec's model is chosen at pick time; pass the spec model if refused starts recur.
    const decided = locked(join(host, 'host-limit.lock'), now, () => capacity(counted({ host, working, running, project, issue: `${top.tracker}#${top.n}`, diskFloor: policy.cleanup.diskFloorGB * 2 ** 30, model: null, folders, own: prompts, wants: true }).input, measured, now));
    return decided.fits ? done('slot', 0, decided.line) : done('no slot', 1, decided.line);
  } catch (e) {
    const why = String(e.stderr || e.message).trim().split('\n')[0];
    return done('error', 1, `pick gate error: ${why}`, why);
  }
}

if (isMain(import.meta.url) && process.argv.slice(2).includes('--catch-up')) {
  // catch-up.mjs imports this file: an await here would wait on itself, so the import resolves after this file is done.
  import('./catch-up.mjs').then(({ catchUpLine }) => {
    const { line, code } = catchUpLine(process.argv.slice(2).filter((a) => a !== '--catch-up'));
    console.log(line);
    process.exit(code);
  }, (e) => {
    // A catch-up precheck that fails starts the run, which reports it.
    console.log(json({ start: true, condition: 'failed', reason: e.message.split('\n')[0], probe: false }));
    process.exit(0);
  });
} else if (isMain(import.meta.url) && process.argv.slice(2).some((a) => a.startsWith('--event-kind'))) {
  // catch-up.mjs imports this file, as above.
  import('./catch-up.mjs').then(({ eventLine }) => {
    const { line, code } = eventLine(process.argv.slice(2));
    console.log(line);
    process.exit(code);
  }, (e) => {
    // An event precheck that fails starts the run, so no event is dropped.
    console.log(json({ start: true, pr: null, kind: null, reason: `precheck error: ${e.message.split('\n')[0]}` }));
    process.exit(0);
  });
} else if (isMain(import.meta.url) && process.argv.slice(2).some((a) => a.startsWith('--host-limit'))) {
  const { out, err, code } = hostLimit(process.argv.slice(2));
  for (const line of err) console.error(line);
  for (const line of out) console.log(line);
  process.exit(code);
} else if (isMain(import.meta.url) && process.argv.slice(2).some((a) => a.startsWith('--hand-over'))) {
  try { handOver(handOverArgs(process.argv.slice(2))); } catch (e) { console.error(escaped(e.message.split('\n')[0])); process.exit(2); }
} else if (isMain(import.meta.url)) {
  const { out, err, code } = pickSweep(process.argv.slice(2));
  for (const line of err) console.error(line);
  for (const line of out) console.log(line);
  process.exit(code);
}

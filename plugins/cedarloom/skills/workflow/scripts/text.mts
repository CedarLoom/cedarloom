// Usage: node text.mts <kind>: prints the most words of the filled text, where the kind has a cap, and the kind's fields, each with what it holds and its limits, as JSON.
// Usage: node text.mts <kind> <fields file> <out file>: fills the kind's template from the fields (JSON), lints it and writes <out file>
// for --body-file (the question kind writes JSON with both question forms); prints the path. Exit 1 prints one line per problem and writes nothing.
// Usage: node text.mts pr [<fields file> <out file>], in the checkout's root: with a pull request template of the checkout, else of the
// owner of its GitHub origin, prints where it came from and its sections, or fills each section the fields name by its heading and checks
// the body as check does; without one, the pr kind. Either way the body needs the five merge risk lines (a Merge risk section the
// template lacks is added, as Done when is) or it is refused.
// Usage: node text.mts check <file> [<template file>]: lints a text written to a project's own template, the template's own lines left out; exit 1 on a problem.
// --issue <issue body file> after a pr fill or a check, once for each issue the pull request closes: exit 1 unless the done rows are as many as the issues' Done when items.
// Usage: node text.mts ready <file> [--red-first]: checks an issue body against the goal rules of a ready spec; exit 1 prints one line per problem.
// --red-first, once the rules pass: runs each done item's check in a detached worktree of origin/HEAD, run in a clone; exit 1 when
// every check passes there (the work is done) or one runs over 60 seconds. It runs the body's commands: only on a body you trust, or in a sandbox.
// Usage: node text.mts template issue <owner> <out file>: writes the template a new work issue starts from, the checkout's own, else
// the owner's default in <owner>/.github, and prints where it came from; exit 1 prints why there is none.
// A "warning:" line (two sentences that may say one fact twice) changes no exit code.
// Exit 2 on a usage error or a file it cannot read.
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, constants, fstatSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveConfig } from '../../../core/config.mts';
import { hookFreeGit, program } from '../../../core/git.mts';
import { ATTRIBUTION, EM_DASH, EMOJI, EMOTICON, prose, uncommented, words } from '../../../core/question.mts';
import { hosted, hostProgram, links, REPO_NAME, runner } from '../../../core/registry.mts';
import type { RepositoryLinks } from '../../../providers/repository/contract.mts';
import { CHECK, KIND_CHECKS, KINDS, MAX_DONE, MAX_DONE_L, SIZES, type Field, type Values } from './text-kinds.mts';
import { MERGE_RISK, MERGE_RISK_FORM, mergeRisk } from '../../../watcher/grade.mts';
import { ownImages } from '../../../core/images.mts';
import { help } from '../../../core/help.mts';

const providersOf = (folder = '.') => resolveConfig({ project: folder, skipProject: true }).providers;

// Two sentences of at least this many content words that share this part of them may say the same fact.
const SAME_WORDS = 6;
const SAME_SHARE = 0.8;

// A sentence and its negation share their content words but say opposite facts.
const NEGATION = /\b(?:not|no|never|nor|none|nothing|without|cannot)\b|n't\b/i;
const STOP = new Set('a an the and or but if then than so of to in on at by for with from as is are was were be been it its this that these those not no do does did has have had will would can could may must should which who what when where how all any each one'.split(' '));

const sentences = (value: string) => prose(value).split(/\n+|(?<=[.!?])\s+(?=\S)/).map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s));
const contentWords = (sentence: string) => new Set(sentence.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_./-]*/gu)?.filter((w) => !STOP.has(w)) ?? []);
const brief = (s: string) => `"${s.split(/\s+/).slice(0, 8).join(' ')}..."`;

// A #number needs owner/repo before it: the script cannot tell which repository a bare one points to.
// Not one: an HTML entity (&#8212;) or the text of a link ([#12](url)), whose URL names the repository.
const bareNumbers = (value: string) => [...prose(value).matchAll(/([\w./-]*)(?<!&)#(\d+)\b(?!\]\()/g)]
  .filter(([, before]) => !REPO_NAME.test(before ?? ''))
  .map(([found]) => found);

type Piece = { where: string; value: string };

// A sentence as it compares to another: case, spacing and the closing punctuation left out.
const normal = (sentence: string) => sentence.toLowerCase().replace(/\s+/g, ' ').replace(/[\s.,;:!?]+$/, '');

// The problems of a set of prose pieces (attribution, characters, bare numbers, a sentence said twice word for word)
// and its warnings: two sentences that share most content words may say one fact twice, or two opposite facts ("grants", "denies").
function lint(pieces: Piece[]): { problems: string[]; warnings: string[] } {
  const problems: string[] = [];
  const warnings: string[] = [];
  const seen: { where: string; normal: string; content: Set<string>; negated: boolean }[] = [];
  for (const { where, value } of pieces) {
    if (ATTRIBUTION.some((pattern) => pattern.test(value))) problems.push(`${where}: AI attribution`);
    const plain = prose(value);
    if (EM_DASH.test(plain)) problems.push(`${where}: an em dash (use a comma, colon, parentheses or two sentences)`);
    if (EMOJI.test(plain) || EMOTICON.test(plain)) problems.push(`${where}: an emoji or emoticon`);
    for (const found of bareNumbers(value)) problems.push(`${where}: ${found} names no repository (write owner/repo#number or a URL)`);
    for (const sentence of sentences(value)) {
      const content = contentWords(sentence);
      if (content.size < SAME_WORDS) continue;
      const same = normal(sentence);
      const negated = NEGATION.test(sentence);
      const copy = seen.find((other) => other.normal === same);
      const twin = copy ?? seen.find((other) => {
        if (other.negated !== negated) return false;
        const shared = [...content].filter((w) => other.content.has(w)).length;
        return shared / (content.size + other.content.size - shared) >= SAME_SHARE;
      });
      if (copy) problems.push(`${where}: says again what ${copy.where} says: ${brief(sentence)}`);
      else if (twin) warnings.push(`${where}: may say again what ${twin.where} says (check the two): ${brief(sentence)}`);
      seen.push({ where, normal: same, content, negated });
    }
  }
  return { problems, warnings };
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

// The problems of one value against its field, and the prose pieces it adds to the lint.
function checkValue(where: string, field: Field, value: unknown, pieces: Piece[]): string[] {
  if (field.keys) {
    const keys = field.keys;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return [`${where}: an object with ${Object.keys(keys).join(', ')}`];
    const item = value as Values;
    return [
      ...Object.keys(item).filter((key) => !Object.hasOwn(keys, key)).map((key) => `${where}.${key}: unknown field`),
      ...Object.entries(keys).flatMap(([key, sub]) => (item[key] === undefined ? (sub.optional ? [] : [`${where}.${key}: missing`]) : checkValue(`${where}.${key}`, sub, item[key], pieces))),
    ];
  }
  if (!isText(value)) return [`${where}: a text`];
  if (field.oneOf && !field.oneOf.includes(value)) return [`${where}: one of ${field.oneOf.join(', ')}`];
  if (field.plain) return [];
  pieces.push({ where, value });
  const count = words(value).length;
  return field.words !== undefined && count > field.words ? [`${where}: ${count} words, over ${field.words}`] : [];
}

// The filled text of kind from values, or the problems that keep it from being written; warnings never do.
// Given its issue's body, a pull request needs one done row per Done when item.
export function fill(kind: string, values: Values, issue?: string | string[], repoLinks: Pick<RepositoryLinks, 'closingLine'> = links(providersOf().repository)): { text: string; problems: []; warnings: string[] } | { text: null; problems: string[]; warnings: string[] } {
  const spec = KINDS[kind];
  if (!spec) throw new Error(`unknown kind ${kind}: ${Object.keys(KINDS).join(', ')}`);
  const pieces: Piece[] = [];
  const problems = Object.keys(values).filter((name) => !Object.hasOwn(spec.fields, name)).map((name) => `${name}: unknown field`);
  for (const [name, field] of Object.entries(spec.fields)) {
    const value = values[name];
    if (value === undefined) {
      if (!field.optional) problems.push(`${name}: missing`);
    } else if (field.items) {
      const [least, most] = field.items;
      if (!Array.isArray(value)) problems.push(`${name}: a list`);
      else {
        if (value.length < least || value.length > most) problems.push(`${name}: ${value.length} items, not ${least} to ${most}`);
        const { items: _list, ...each } = field;
        value.forEach((item, i) => problems.push(...checkValue(`${name}[${i}]`, each, item, pieces)));
      }
    } else problems.push(...checkValue(name, field, value, pieces));
  }
  // The kind's own checks read the fields' types, so they run only on fields of the right type and number.
  if (!problems.length) problems.push(...(KIND_CHECKS[kind]?.(values) ?? []), ...(issue === undefined ? [] : doneCount((values['done'] as unknown[] | undefined)?.length ?? 0, issue)));
  const { problems: found, warnings } = lint(pieces);
  problems.push(...found);
  const text = problems.length ? '' : spec.render(values, repoLinks.closingLine);
  problems.push(...imageProblems(text));
  const count = words(text).length;
  if (spec.words !== undefined && count > spec.words) problems.push(`body: ${count} words, over ${spec.words}`);
  return problems.length ? { text: null, problems, warnings } : { text, problems: [], warnings };
}

// A text written without a template script: prose lines only, so tables, headings and HTML comments pass.
// Lines that the project's own template holds are its text, not the writer's: they pass too.
// A template's closing line left for the writer (`Closes #`) needs the issue filled in, or None for a task without one.
// Given the issue's body, the text's Done when part needs one row per Done when item of the issue.
export const check = (text: string, template = '', issue?: string | string[], repoLinks: Pick<RepositoryLinks, 'closingLine'> = links(providersOf().repository)) => {
  const fixed = new Set(template.split('\n').map((line) => line.trim()).filter(Boolean));
  const body = uncommented(text.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ''));
  const result = lint(body.split(/\n\s*\n/)
    .map((block) => block.split('\n').filter((line) => !/^\s*(\||#{1,6}(\s|$))/.test(line) && !fixed.has(line.trim())).join('\n'))
    .map((value, i) => ({ where: `paragraph ${i + 1}`, value })));
  const empty = /^\s*(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?) #\s*$/im;
  const example = repoLinks.closingLine('owner/repo', 1).replace(/1$/, 'number');
  const providerClosed = repoLinks.closingLine('__R__', 0).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('__R__', '[\\w.-]+/[\\w.-]+').replace('0', '[1-9]\\d*');
  const closed = new RegExp(`^\\s*(?:${providerClosed}|(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?) [\\w.-]+/[\\w.-]+#[1-9]\\d*|none)\\s*$`, 'im');
  if (empty.test(template) && (empty.test(body) || !closed.test(body))) {
    result.problems.push(`closing line: write ${example} for the task's issue, or None when it has none`);
  }
  result.problems.push(...imageProblems(uncommented(text)));
  if (issue !== undefined) result.problems.push(...doneCount(doneItems(text).length, issue));
  return result;
};

// A body embeds no image from an outside host (core/images.mts): make it a link, or attach the image to the forge.
const imageProblems = (text: string) => ownImages(text).found.map((embed) => `an image embed from an outside host: ${embed} (make it a link)`);

// The body without fenced code and HTML comments, such as the agent marker of a filed issue: neither is read as spec text.
const outsideCode = (body: string) => uncommentedOutsideSpans(body.replace(/\r\n?/g, '\n').replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' '));
// A code span holds no comment: `<!--` in one opens nothing.
const uncommentedOutsideSpans = (text: string) => {
  const spans: string[] = [];
  const masked = text.replace(/`[^`\n]*`/g, (span) => `\u0000${spans.push(span) - 1}\u0000`);
  return uncommented(masked).replace(/\u0000(\d+)\u0000/g, (_, i: string) => spans[Number(i)] ?? '');
};

// The items of a text's Done when part (a label or a heading), outside code and HTML comments: an issue's done items or a pull request's done rows.
export const doneItems = (body: string): string[] => {
  // The Done when part runs to the first line at the margin that is neither blank nor a list item: a heading or the next label.
  const part = /^[#*_ \t]*Done when\b[^\n]*\n([\s\S]*?)(?=^(?![ \t]|[-*+][ \t]|\d+[.)][ \t]|$)|(?![\s\S]))/im.exec(outsideCode(body))?.[1] ?? '';
  const bullet = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]/;
  const top = Math.min(...part.split('\n').map((line) => bullet.exec(line)?.[1]?.length ?? Infinity));
  // An item holds its wrapped lines and sub-items.
  return part.split('\n').reduce<string[]>((items, line) => {
    if (bullet.exec(line)?.[1]?.length === top) items.push(line);
    else if (items.length) items[items.length - 1] += `\n${line}`;
    return items;
  }, []);
};

// A pull request gives one done row per Done when item of its issue, of each issue where it closes several.
const doneCount = (rows: number, issue: string | string[]) => {
  const items = [issue].flat().reduce((n, body) => n + doneItems(body).length, 0);
  return rows === items ? [] : [`done: ${rows} rows, the issue has ${items} Done when items`];
};

// A GitHub issue form renders each field as a heading with its value on the lines below it (GitHub Docs, "Syntax for issue forms"),
// and an optional field left empty as this text: no value.
const NO_RESPONSE = '_No response_';
// The value lines of each `### <name>` field outside code, up to the next heading, without list markers or blank lines; a field that
// holds only NO_RESPONSE is left out, and one whose value code blanked (a field with `render:`) has no line.
const formFields = (code: string, name: string) => [...code.matchAll(new RegExp(String.raw`^#{1,6}[ \t]+${name}[ \t]*\n([\s\S]*?)(?=^#{1,6}[ \t]|(?![\s\S]))`, 'gim'))]
  .map((m) => (m[1] ?? '').split('\n').map((line) => line.trim().replace(/^(?:[-*+>]|\d+[.)])[ \t]*/, '')).filter(Boolean))
  .filter((lines) => !(lines.length === 1 && lines[0] === NO_RESPONSE));

// The value of an issue body's Size line (`**Size:** M`) outside code, else the first line of its Size form field, null without one.
export const size = (body: string) => {
  const code = outsideCode(body);
  return /^[*_ \t]*Size[*_]*:[*_]*[ \t]*(\S.*?)[ \t]*$/im.exec(code)?.[1] ?? formFields(code, 'Size').find((lines) => lines.length)?.[0] ?? null;
};

// The value of an issue body's Goal line (`**Goal:** text`) outside code, else the first line of its Goal heading or form field, null
// without one.
export const goal = (body: string) => {
  const code = outsideCode(body);
  return /^[*_ \t]*Goal[*_]*:[*_]*[ \t]*(\S.*?)[ \t]*$/im.exec(code)?.[1] ?? formFields(code, 'Goal').find((lines) => lines.length)?.[0] ?? null;
};

// The first line of each Done when item, without its list marker, checkbox and Check: command.
export const doneLines = (body: string) => doneItems(body).map((item) => (item.split('\n')[0] ?? '').replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/, '').replace(/[ \t]*Check:.*$/, '').trim());

// The items of an issue body's Starts after lines (`**Starts after:** 2026-12-13T18:16Z, owner/repo#12`, also in a list or a quote)
// and Starts after form fields (one item or more per line) outside code, split at commas, each without its backticks: a UTC time
// (minutes, seconds optional) as its time in milliseconds, a pull request as owner/repo#number, any other item as bad; empty: the lines
// and fields with no item, whose items the ready check wants written out. All empty and 0 without either.
export const startsAfter = (body: string) => {
  const code = outsideCode(body);
  const labels = [...code.matchAll(/^(?:[-*_> \t]|\d+[.)])*Starts after[*_]*:[*_ \t]*(.*?)[*_ \t]*$/gim)].map((m) => m[1] ?? '');
  // A field that holds a Starts after line is read through that line.
  const fields = formFields(code, 'Starts after').filter((lines) => !lines.some((line) => /Starts after[*_]*:/i.test(line))).map((lines) => lines.join(','));
  const lines = [...labels, ...fields].map((value) => value.split(',').map((s) => s.trim().replace(/^`(.*)`$/, '$1').trim()).filter(Boolean));
  const items = lines.flat(), empty = lines.filter((l) => !l.length).length;
  const times: { item: string; at: number }[] = [], pulls: string[] = [], bad: string[] = [];
  for (const item of items) {
    const at = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?Z$/.test(item) ? Date.parse(item) : NaN;
    // A day the month lacks, as 2026-02-30, parses to another day.
    if (!Number.isNaN(at) && new Date(at).toISOString().startsWith(item.slice(0, -1))) times.push({ item, at });
    else if (/^(?!.*\.[Gg][Ii][Tt]#)[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}#[1-9]\d{0,9}$/.test(item)) pulls.push(item);
    else bad.push(item);
  }
  return { times, pulls, bad, empty };
};

// The ways an issue body breaks the goal rules of a ready spec (docs/decisions/0007-specs-checked-once-when-written.md): a Size of S, M or L,
// at most the goal kind's words, 1 to 6 done items (1 to 8 for size L) each with its check, no line left as an open question, and each Starts after line with items on it, each a UTC time or a pull request.
export const ready = (body: string): string[] => {
  const problems: string[] = [];
  const text = body.replace(/\r\n?/g, '\n');
  const code = outsideCode(text);
  const given = size(text);
  if (!(SIZES as readonly (string | null)[]).includes(given)) problems.push(`size: ${given === null ? 'no Size line' : shown(given)}, not ${SIZES.slice(0, -1).join(', ')} or ${SIZES.at(-1)}`);
  const after = startsAfter(text);
  for (const item of after.bad) problems.push(`starts after: ${shown(item)}, not a UTC time as 2026-12-13T18:16Z or a pull request as owner/repo#12`);
  if (after.empty) problems.push('starts after: a line with no item (write its items on the line itself, separated by commas)');
  const count = words(text).length;
  const most = KINDS['goal']?.words ?? 0;
  if (count > most) problems.push(`body: ${count} words, over ${most}`);
  const done = doneItems(text);
  const mostDone = given === 'L' ? MAX_DONE_L : MAX_DONE;
  if (done.length < 1 || done.length > mostDone) problems.push(`done: ${done.length} items, not 1 to ${mostDone}`);
  done.forEach((item, i) => { if (!CHECK.test(item)) problems.push(`done[${i}]: no Check: with the command in a code span`); });
  // An unclosed comment hides the text after it on GitHub, where the worker still reads it.
  if (code.replace(/`[^`\n]*`/g, ' ').includes('<!--')) problems.push('an unclosed HTML comment (<!--) hides the text after it: close it or delete it');
  for (const line of code.split('\n')) {
    if (/^\s*(\||#{1,6}(\s|$))/.test(line)) continue;
    if (/\?[\s*_]*$/.test(prose(line))) problems.push(`open question (decide it before ready): ${shown(brief(line.trim()))}`);
  }
  return problems;
};

// The only variables a check gets: no token from the environment. HOME still reaches the user's stored credentials, hence the sandbox.
const CHECK_ENV = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TZ'];

// Whether command passes in cwd: true, false, or 'slow' when it runs over cap milliseconds. The check and every process it starts run in
// a process group of their own, killed when the check ends or its time is up, so none outlives it.
const passes = (command: string, cwd: string, cap: number) => new Promise<boolean | 'slow'>((resolve, reject) => {
  const env = Object.fromEntries(CHECK_ENV.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]])));
  const child = spawn('/bin/sh', ['-c', command], { cwd, env: { ...env, GIT_TERMINAL_PROMPT: '0' }, stdio: 'ignore', detached: true, windowsHide: true });
  // A child that never started has no pid, and the group 0 would be this process's own.
  const kill = () => { if (child.pid) try { process.kill(-child.pid, 'SIGKILL'); } catch { /* the group has ended */ } };
  let slow = false;
  const timer = setTimeout(() => { slow = true; kill(); }, cap);
  child.on('error', (error) => { clearTimeout(timer); reject(error); });
  child.on('exit', (status) => {
    clearTimeout(timer);
    kill();
    resolve(slow ? 'slow' : status === 0);
  });
});

// The red-first check of a ready body: each done item's check runs, in order, in a detached worktree of the default branch of the clone
// at repo (origin/HEAD as last fetched). One failing check ends it with no problem: the work is still to do. A body whose checks all
// pass there describes work already done; a check over cap milliseconds is stopped and reported as too slow.
export async function redFirst(body: string, repo = '.', cap = 60_000): Promise<string[]> {
  // An earlier check can have written the clone's git config: each call turns off its hooks and refuses a setting that runs a command.
  const git = hookFreeGit(repo);
  const run = (...args: string[]) => git(...args).trim();
  const branch = run('for-each-ref', '--format=%(symref:short)', 'refs/remotes/origin/HEAD');
  if (!branch) throw new Error(`${repo} has no origin/HEAD: run git remote set-head origin --auto in the clone`);
  const commit = run('rev-parse', '--verify', `${branch}^{commit}`);
  const worktrees = join(realpathSync(run('rev-parse', '--path-format=absolute', '--git-common-dir')), 'worktrees');
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-red-first-'));
  const tree = join(folder, 'tree');
  // The worktree's folder in the clone's git folder, read before a check runs. Cleanup deletes it and the tree without git: a check
  // can lock the worktree or write a setting that hookFreeGit refuses, and neither may keep the worktree or cost the verdict.
  let admin: string | undefined;
  try {
    run('worktree', 'add', '--detach', tree, commit);
    const found = realpathSync(hookFreeGit(tree)('rev-parse', '--absolute-git-dir').trim());
    if (dirname(found) !== worktrees) throw new Error(`the worktree of ${tree} has its git folder at ${found}, outside ${worktrees}`);
    admin = found;
    const checks = doneItems(body).map((item) => CHECK.exec(item)?.[1] ?? '');
    for (const [i, command] of checks.entries()) {
      const passed = await passes(command, tree, cap);
      if (passed === 'slow') return [`done[${i}]: its check ran over ${cap / 1000} seconds and was stopped: too slow for the red-first check`];
      if (!passed) return [];
    }
    return [`done: every check already passes on ${branch} (${commit.slice(0, 12)}): the body describes work already done`];
  } finally {
    rmSync(folder, { recursive: true, force: true });
    if (admin) rmSync(admin, { recursive: true, force: true });
  }
}

const entries = (folder: string) => { try { return readdirSync(folder); } catch { return undefined; } };
// An issue template's front matter (name, about, labels) is GitHub's, not part of the body.
const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n)+/;
// A shown line of a server's or a program's text: no control or bidirectional characters that rewrite the terminal.
const shown = (value: string) => (value.trim().split('\n')[0] ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '?');
// A template file of the checkout, never through a link in its folder or at the file (one could copy a file from outside it into a public body) or a FIFO.
const readOwn = (folder: string, place: string, name: string) => {
  const dir = join(folder, place);
  if (realpathSync(dir) !== join(realpathSync(folder), place)) throw new Error(`${dir} is a link`);
  const file = join(dir, name);
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file} is no regular file`);
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
};
const notFound = (error: unknown) => /HTTP 404/.test(String((error as { stderr?: unknown }).stderr ?? ''));

// The template a new pull request (pr) or work issue (issue) starts from, as GitHub finds it: the checkout's own, else the owner's
// default in <owner>/.github, read through gh; either in any case of the name, a pull request's in .github/, the root or docs/.
// A checkout with issue templates of its own and no work.md among them gets none: GitHub then shows no default of the owner.
// failed: why a read of the owner's templates failed, where one did.
export function template(kind: 'pr' | 'issue', owner: string | undefined, folder = '.', cli?: string): { text: string; from: string } | { text: null; note: string; failed?: string } {
  const name = kind === 'pr' ? 'pull_request_template.md' : 'work.md';
  const places = kind === 'pr' ? ['.github', '', 'docs'] : ['.github/ISSUE_TEMPLATE'];
  const body = (text: string) => (kind === 'issue' ? text.replace(FRONT_MATTER, '') : text);
  const fallback = `fill the ${kind === 'pr' ? 'pr' : 'goal or bug'} kind`;
  for (const place of places) {
    const found = entries(join(folder, place))?.find((entry) => entry.toLowerCase() === name);
    if (found) return { text: body(readOwn(folder, place, found)), from: join(place, found) };
  }
  if (kind === 'issue' && entries(join(folder, '.github', 'ISSUE_TEMPLATE'))?.length) return { text: null, note: `the repository's own issue templates hold no ${name}: ${fallback}` };
  if (owner === undefined) return { text: null, note: `the checkout has no provider origin to name an owner whose default to read: ${fallback}` };
  const providers = providersOf(folder);
  const file = cli === undefined ? hostProgram('repository', providers.repository) : cli;
  if (!file) return { text: null, note: `the ${providers.repository} CLI is not on PATH, so ${owner}/.github was not read: ${fallback}` };
  const { repository } = hosted(providers, runner({ program: file, env: () => ({ ...process.env, GH_PROMPT_DISABLED: '1' }), timeout: 30_000, maxBuffer: 1 << 20 }));
  const defaults = `${owner}/.github`;
  try {
    for (const place of places) {
      let listed: string[];
      try {
        listed = repository.folderFiles(defaults, place);
      } catch (error) {
        if (notFound(error)) continue;
        throw error;
      }
      const found = listed.find((file) => file.toLowerCase() === name);
      if (found === undefined) continue;
      const path = place ? `${place}/${found}` : found;
      return { text: body(repository.rawFile(defaults, path)), from: `${defaults}/${path}` };
    }
    return { text: null, note: `neither the checkout nor ${owner}/.github has a ${kind === 'pr' ? 'pull request' : 'work issue'} template: ${fallback}` };
  } catch (error) {
    const failed = `could not read the templates of ${owner}/.github (${shown(String((error as { stderr?: unknown }).stderr ?? '')) || shown((error as Error).message)})`;
    return { text: null, note: `${failed}: ${fallback}`, failed };
  }
}

// The owner of the repository the checkout's origin names, as the repository provider parses it; undefined without one.
const originOwner = (folder: string) => {
  const git = program('git');
  if (!git) return undefined;
  try {
    const url = execFileSync(git, ['-C', folder, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });
    return links(providersOf(folder).repository).parseRepository(url.trim())?.split('/')[0];
  } catch {
    // No repository, or one without an origin.
    return undefined;
  }
};

const FENCE = /^\s*(?:```|~~~)/;
const HEADING = /^#{1,6}[ \t]+(.*?)[ \t#]*$/;
// The name of a template's text above its first heading, as a section of its own.
const TOP = '(top)';
// The sections the fields may add where the template lacks them, in this order: the done rows and the merge risk lines.
const ADDED = ['Done when', MERGE_RISK];
// The sections of a template: the text above its first heading (TOP, line -1), where it holds any, then each heading line outside
// code; each with the template's text under it and the line that ends it (the next heading).
export const sections = (template: string) => {
  const lines = template.replace(/\r\n?/g, '\n').split('\n');
  const found: { heading: string; line: number; end: number }[] = [{ heading: TOP, line: -1, end: lines.length }];
  let fence = false;
  lines.forEach((line, i) => {
    if (FENCE.test(line)) fence = !fence;
    const heading = fence ? undefined : HEADING.exec(line)?.[1];
    if (!heading) return;
    const last = found.at(-1);
    if (last) last.end = i;
    found.push({ heading, line: i, end: lines.length });
  });
  return found.map((section) => ({ ...section, text: lines.slice(section.line + 1, section.end).join('\n').trim() })).filter((section) => section.line >= 0 || section.text !== '');
};

// The template with the text of each section that values name (case aside) replaced by its value; a section the values leave out
// keeps the template's text, where check finds a closing line left empty. An ADDED part the template lacks is added at the end;
// any other name the template has no section of is a problem.
export function fillTemplate(template: string, values: Values): { text: string; problems: [] } | { text: null; problems: string[] } {
  const key = (name: string) => name.trim().toLowerCase();
  const parts = sections(template);
  const has = (name: string) => parts.some((part) => key(part.heading) === key(name));
  const problems = Object.entries(values).flatMap(([name, value]) => [
    ...(has(name) || ADDED.some((added) => key(added) === key(name)) ? [] : [`${name}: no section of the template, whose sections are ${parts.map((part) => part.heading).join(', ')}`]),
    ...(isText(value) ? [] : [`${name}: a text`]),
  ]);
  if (problems.length) return { text: null, problems };
  const given = new Map(Object.entries(values).map(([name, value]) => [key(name), (value as string).trim()]));
  const lines = template.replace(/\r\n?/g, '\n').split('\n');
  const out = parts.flatMap((part) => {
    const value = given.get(key(part.heading));
    if (value === undefined) return lines.slice(Math.max(part.line, 0), part.end);
    return part.line < 0 ? [value, ''] : [lines[part.line] ?? '', '', value, ''];
  });
  const added = ADDED.flatMap((name) => { const value = has(name) ? undefined : given.get(key(name)); return value === undefined ? [] : [`## ${name}\n\n${value}`]; });
  return { text: [out.join('\n').trimEnd(), ...added].filter(Boolean).join('\n\n') + '\n', problems: [] };
}

// A pull request body in one call: the checkout's template, else the owner's default, filled from values keyed by its headings and
// checked as check does, with its Merge risk section's five lines (grade.mts mergeRisk), which the watcher grades the merge by; without
// either, the pr kind. A failed read of the owner's templates throws: the kind would hide it.
export function pullRequest(values: Values, issue?: string | string[], folder = '.', cli?: string): { text: string | null; problems: string[]; warnings: string[]; from?: string } {
  const repoLinks = links(providersOf(folder).repository);
  const found = template('pr', originOwner(folder), folder, cli);
  if (found.text === null) {
    if (found.failed) throw new Error(found.failed);
    return fill('pr', values, issue, repoLinks);
  }
  const filled = fillTemplate(found.text, values);
  if (filled.text === null) return { text: null, problems: filled.problems, warnings: [], from: found.from };
  const { problems, warnings } = check(filled.text, found.text, issue, repoLinks);
  const risk = mergeRisk(filled.text);
  if ('problem' in risk) problems.push(`${risk.problem}; give the ${MERGE_RISK_FORM}`);
  return { text: problems.length ? null : filled.text, problems, warnings, from: found.from };
}

// O_NOFOLLOW: a link planted at the out path never redirects the write to another file; the folders of the path are the caller's.
const write = (to: string, text: string) => {
  const fd = openSync(to, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o644);
  try { writeFileSync(fd, text); } finally { closeSync(fd); }
};

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const args = process.argv.slice(2);
  const issueFiles: (string | undefined)[] = [];
  for (let at = args.indexOf('--issue'); at !== -1; at = args.indexOf('--issue')) issueFiles.push(args.splice(at, 2)[1]);
  const red = args.indexOf('--red-first');
  if (red !== -1) args.splice(red, 1);
  const [kind, from, to, extra] = args;
  try {
    if (issueFiles.length && (issueFiles.includes(undefined) || (kind !== 'pr' && kind !== 'check'))) throw new Error('usage: --issue <issue body file> goes with a pr fill or check');
    if (red !== -1 && kind !== 'ready') throw new Error('usage: --red-first goes with ready');
    const issue = issueFiles.length ? issueFiles.map((f) => readFileSync(f!, 'utf8')) : undefined;
    if (kind === 'template' && from === 'issue' && to !== undefined && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(to) && extra !== undefined && args.length === 4) {
      const found = template(from, to);
      if (found.text === null) {
        console.error(found.note);
        process.exitCode = 1;
      } else {
        write(extra, found.text);
        console.log(`${extra} (from ${found.from})`);
      }
    } else if (kind === 'check' && from !== undefined && extra === undefined) {
      const { problems, warnings } = check(readFileSync(from, 'utf8'), to === undefined ? '' : readFileSync(to, 'utf8'), issue);
      for (const line of [...problems, ...warnings.map((w) => `warning: ${w}`)]) console.error(line);
      process.exitCode = problems.length ? 1 : 0;
    } else if (kind === 'ready' && from !== undefined && to === undefined) {
      const body = readFileSync(from, 'utf8');
      const rules = ready(body);
      const problems = rules.length || red === -1 ? rules : await redFirst(body);
      for (const line of problems) console.error(line);
      process.exitCode = problems.length ? 1 : 0;
    } else if (kind === 'pr' && from === undefined && issue === undefined) {
      const found = template('pr', originOwner('.'));
      if (found.text === null && found.failed) throw new Error(found.failed);
      const fields = found.text === null ? { words: KINDS['pr']?.words, fields: KINDS['pr']?.fields } : { from: found.from, sections: { ...Object.fromEntries(sections(found.text).map((part) => [part.heading, part.text])), ...(sections(found.text).some((part) => part.heading.toLowerCase() === MERGE_RISK.toLowerCase()) ? {} : { [MERGE_RISK]: `added: the ${MERGE_RISK_FORM}` }) } };
      console.log(JSON.stringify(fields, null, 2));
    } else if (kind === 'pr' && from !== undefined && to !== undefined && extra === undefined) {
      const values: unknown = JSON.parse(readFileSync(from, 'utf8'));
      if (typeof values !== 'object' || values === null || Array.isArray(values)) throw new Error(`${from}: no JSON object`);
      const result = pullRequest(values as Values, issue);
      for (const line of [...result.problems, ...result.warnings.map((w) => `warning: ${w}`)]) console.error(line);
      if (result.text === null) process.exitCode = 1;
      else {
        write(to, result.text);
        console.log(result.from === undefined ? to : `${to} (from ${result.from})`);
      }
    } else if (kind !== undefined && Object.hasOwn(KINDS, kind) && from === undefined && issue === undefined) {
      console.log(JSON.stringify({ words: KINDS[kind]?.words, fields: KINDS[kind]?.fields }, null, 2));
    } else if (kind !== undefined && Object.hasOwn(KINDS, kind) && from !== undefined && to !== undefined && extra === undefined) {
      const values: unknown = JSON.parse(readFileSync(from, 'utf8'));
      if (typeof values !== 'object' || values === null || Array.isArray(values)) throw new Error(`${from}: no JSON object`);
      const result = fill(kind, values as Values, issue);
      for (const line of [...result.problems, ...result.warnings.map((w) => `warning: ${w}`)]) console.error(line);
      if (result.text === null) process.exitCode = 1;
      else {
        write(to, result.text);
        console.log(to);
      }
    } else throw new Error(`usage: node text.mts <kind> [<fields file> <out file>], check <file> [<template file>], ready <file> [--red-first] or template issue <owner> <out file>; pr finds and fills a pull request template; --issue <issue body file> after a pr fill or check; kinds: ${Object.keys(KINDS).join(', ')}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}

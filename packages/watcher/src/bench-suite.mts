// The bench suite file (docs/plugins/suites.md): its checked reading, the parts of it a run takes, and who reviews a run's final diff. The
// bench runs a suite, and the watcher's leftover runs pick from the user's.
import { join } from 'node:path';
import { flowRefusal, isObject, labelOf, reviewerOf, text, VARIANTS, VERSION, type Configuration, type Variant } from './bench-lines.mts';
import { plainFile, userFolder } from '@cedarloom/config/config';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { AGENTS, workerOf, type Agent } from '@cedarloom/hosts/registry';
import { RISKS, type Risk } from '@cedarloom/shared/ranks';
import { CHILD_ARGS, judgeOf, type Candidate } from './judges.mts';
import { ENTRY } from './queue.mts';

type Env = Record<string, string | undefined>;
type Doc = Record<string, unknown>;

// The variants a run on Codex or Antigravity takes: no-plugins and no-rules switch off a layer of Claude Code's harness, and a version
// loads through Claude Code's --plugin-dir.
const ANY_AGENT: Variant[] = ['full', 'no-review', 'no-recheck'];
// A task and a suite of a bench suite file (docs/plugins/suites.md): successCriteria holds the task's checks, startingRepoRefs its commit. repo:
// the task's owner/repo as written, else that of a title owner/repo#n; none without either. mergeRef: the commit that solved it, the
// merge of its closing pull request; its checks must fail at its start and pass there. referencePaths: the files at mergeRef that
// grade a run, written over its clone before the checks, so a test the worker wrote does not. heading: the issue's title, which the record
// keeps beside the title, the reference.
export type Task = { title: string; heading?: string; repo?: string; prompt: string; install?: string[]; successCriteria: string[]; startingRepoRefs: string[]; mergeRef?: string; referencePaths?: string[]; tags: string[] };
// risk: the class of each task of the suite that has no risk:<class> tag.
export type Suite = { name: string; configurations: Configuration[]; tasks: Task[]; tokenCap: number; risk?: Risk };

// A run's tokens past this cap (input, output and cache writes) stop it unsolved.
const TOKEN_CAP = 2_000_000;
export const VERSION_RULE = 'must be a tag, a branch, a commit id or pull/<n> of CedarLoom/cedarloom';

// A file path in a repository: relative, with / between its parts, none of them empty, . or .., and no .git part.
const REPO_PATH = /^(?!.*(?:^|\/)(?:\.\.?|\.git)(?:\/|$))(?!.*\/\/)[^/\\\0][^\\\0]*(?<!\/)$/is;
export const sameConfiguration = (a: Configuration, b: Configuration) => labelOf(a) === labelOf(b);

// A task's repo: as written, else the owner/repo of a title owner/repo#n.
function repoOfTask(written: string | undefined, title: string): { repo?: string } {
  const repo = written ?? ENTRY.exec(title)?.[1];
  return repo === undefined ? {} : { repo };
}

// The suite of doc, checked; throws naming each wrong field.
export function suiteOf(doc: unknown, file: string): Suite {
  const found: string[] = [];
  if (!isObject(doc)) throw new Error(`${file}: a suite is a JSON object with name, configurations and tasks`);
  if (!text(doc['name'])) found.push('name: must be a non-empty text');
  const configurations: Configuration[] = [];
  if (!Array.isArray(doc['configurations']) || !doc['configurations'].length) found.push('configurations: must be a non-empty list');
  else for (const [i, c] of doc['configurations'].entries()) {
    const at = `configurations[${i}]`;
    if (!isObject(c) || !(AGENTS as readonly unknown[]).includes(c['agent']) || !text(c['model'])) { found.push(`${at}: must hold agent (${AGENTS.join(', ')}) and model`); continue; }
    const variant = c['variant'] ?? 'full';
    if (!VARIANTS.includes(variant as Variant)) { found.push(`${at}.variant: must be one of ${VARIANTS.join(', ')}`); continue; }
    if (c['version'] !== undefined && !(typeof c['version'] === 'string' && VERSION.test(c['version']))) { found.push(`${at}.version: ${VERSION_RULE}`); continue; }
    if (c['agent'] !== 'claude' && (!ANY_AGENT.includes(variant as Variant) || c['version'] !== undefined)) { found.push(`${at}: ${String(c['agent'])} runs the variants ${ANY_AGENT.slice(0, -1).join(', ')} and ${ANY_AGENT.at(-1)} without a version, as the others switch Claude Code's harness`); continue; }
    try { workerOf({ agent: c['agent'] as string, model: c['model'] as string, effort: c['effort'] as string | undefined }); } catch (e) { found.push(`${at}: ${(e as Error).message.replace(/^usage: /, '')}`); continue; }
    const review = reviewerOf(c['review']);
    if (c['review'] !== undefined && review === undefined) { found.push(`${at}.review: must hold agent (${AGENTS.join(', ')}), model and effort as a configuration does`); continue; }
    if (review !== undefined && variant === 'no-review') { found.push(`${at}: no-review runs no reviewer for review to name`); continue; }
    const flowed = flowRefusal(c['flow'], variant, c['version']);
    if (flowed) { found.push(`${at}.flow: ${flowed}`); continue; }
    const configuration = { agent: c['agent'], model: c['model'], ...(c['effort'] === undefined ? {} : { effort: c['effort'] }), variant, ...(review === undefined ? {} : { review }), ...(c['version'] === undefined ? {} : { version: c['version'] }), ...(c['flow'] === undefined ? {} : { flow: c['flow'] }) } as Configuration;
    if (configurations.some((o) => sameConfiguration(o, configuration))) found.push(`${at}: ${labelOf(configuration)} is named twice`);
    else configurations.push(configuration);
  }
  const tasks: Task[] = [];
  if (!Array.isArray(doc['tasks']) || !doc['tasks'].length) found.push('tasks: must be a non-empty list');
  else for (const [i, t] of doc['tasks'].entries()) {
    const at = `tasks[${i}]`;
    const texts = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every(text);
    if (!isObject(t) || !text(t['title']) || !text(t['prompt'])) { found.push(`${at}: must hold title and prompt`); continue; }
    if (!texts(t['successCriteria'])) found.push(`${at}.successCriteria: must be a non-empty list of check commands`);
    else if (t['install'] !== undefined && !(Array.isArray(t['install']) && t['install'].every(text))) found.push(`${at}.install: must be a list of shell commands`);
    else if (!texts(t['startingRepoRefs']) || (t['startingRepoRefs'] as string[]).length !== 1) found.push(`${at}.startingRepoRefs: must be a list of one commit of this repository`);
    else if (t['tags'] !== undefined && !(Array.isArray(t['tags']) && t['tags'].every(text))) found.push(`${at}.tags: must be a list of texts`);
    else if (t['heading'] !== undefined && !text(t['heading'])) found.push(`${at}.heading: must be a non-empty text`);
    else if (t['repo'] !== undefined && !(typeof t['repo'] === 'string' && REPO_NAME.test(t['repo']))) found.push(`${at}.repo: must be owner/repo`);
    else if (t['mergeRef'] !== undefined && !text(t['mergeRef'])) found.push(`${at}.mergeRef: must be a commit of this repository`);
    else if (t['referencePaths'] !== undefined && !(t['mergeRef'] !== undefined && Array.isArray(t['referencePaths']) && t['referencePaths'].every((p) => typeof p === 'string' && REPO_PATH.test(p)))) found.push(`${at}.referencePaths: must be a list of file paths in the repository, with a mergeRef`);
    else if (tasks.some((o) => o.title === t['title'])) found.push(`${at}: the title ${String(t['title'])} is named twice`);
    else tasks.push({ title: t['title'] as string, ...(t['heading'] === undefined ? {} : { heading: t['heading'] as string }), ...repoOfTask(t['repo'], t['title'] as string), prompt: t['prompt'] as string, ...(t['install'] === undefined ? {} : { install: t['install'] as string[] }), successCriteria: t['successCriteria'] as string[], startingRepoRefs: t['startingRepoRefs'] as string[], ...(t['mergeRef'] === undefined ? {} : { mergeRef: t['mergeRef'] as string }), ...(t['referencePaths'] === undefined ? {} : { referencePaths: t['referencePaths'] as string[] }), tags: (t['tags'] ?? []) as string[] });
  }
  if (doc['risk'] !== undefined && !RISKS.includes(doc['risk'] as Risk)) found.push(`risk: must be one of ${RISKS.join(', ')}`);
  const cap = doc['tokenCap'] ?? TOKEN_CAP;
  if (!Number.isSafeInteger(cap) || (cap as number) < 1) found.push('tokenCap: must be a whole number of tokens above 0');
  if (found.length) throw new Error(`${file}: ${found.join('; ')}`);
  return { name: doc['name'] as string, configurations, tasks, tokenCap: cap as number, ...(doc['risk'] === undefined ? {} : { risk: doc['risk'] as Risk }) };
}

// The suite of a bench run for model: each configuration on model, each once.
export function withModel(suite: Suite, model: string): Suite {
  const configurations = suite.configurations.map((c) => ({ ...c, model })).filter((c, i, all) => all.findIndex((o) => sameConfiguration(o, c)) === i);
  return { ...suite, configurations };
}

// The splits bench run takes: all runs every task.
export const SPLITS = ['dev', 'heldout', 'all'] as const;
export type Split = (typeof SPLITS)[number];
// The suite with only the tasks of split.
export function ofSplit(suite: Suite, split: Split): Suite {
  return split === 'all' ? suite : { ...suite, tasks: suite.tasks.filter((t) => (t.tags.includes('split:heldout') ? 'heldout' : 'dev') === split) };
}

// The suite file's document, checked by suiteOf; null when there is no such file. A link or anything but a file is refused. Its
// fields stay as written: a change writes them back.
export function suiteDoc(file: string): Doc | null {
  const source = plainFile(file);
  if (source === null) return null;
  let doc: unknown;
  try { doc = JSON.parse(source); } catch (e) { throw new Error(`${file}: ${(e as Error).message}`); }
  suiteOf(doc, file);
  return doc as Doc;
}

// The folder of the user's suites.
export const userSuites = (env: Env) => join(userFolder(env), 'bench');
// The user's suite of name, checked by suiteOf; null when there is none.
export function userSuite(name: string, env: Env = process.env): { file: string; suite: Suite } | null {
  const file = join(userSuites(env), `${name}.json`);
  const doc = suiteDoc(file);
  return doc === null ? null : { file, suite: suiteOf(doc, file) };
}

// The reviewer and judge of a run's final diff on builder: the first review candidate a judge call can run, and the judge role's first
// candidate on another vendor than builder (else its first), each a child run: a batch provider's judge answers no single call.
// findingsLeft runs neither unless both exist.
export function diffReviewers(models: { review: ({ candidates: Candidate[] } | { command: string })[]; judge: { candidates: Candidate[] } }, builder: Agent): { reviewer: Candidate | undefined; judge: Candidate | undefined } {
  const child = (candidates: Candidate[]) => ({ candidates: candidates.filter((c) => Object.hasOwn(CHILD_ARGS, c.agent)) });
  const reviewer = judgeOf(child(models.review.flatMap((r) => ('candidates' in r ? r.candidates : []))), null);
  const judge = judgeOf(child(models.judge.candidates), builder);
  return { reviewer, judge };
}

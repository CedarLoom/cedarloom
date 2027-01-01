// The bench suite file (docs/plugins/suites.md): its checked reading, the parts of it a run takes, and who reviews a run's final diff. The
// bench runs a suite.
import { join } from 'node:path';
import { flowRefusal, isCap, labelOf, leavesOf, reviewerOf, text, VARIANTS, VERSION, type Configuration, type Variant } from './bench-lines.mts';
import { plainFile, userErrors, userFolder } from '@cedarloom/config/config';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { AGENTS, HOSTS, isAgent, workerOf, type Agent } from '@cedarloom/hosts/registry';
import { escaped } from '@cedarloom/shared/child';
import { RISKS, type Risk } from '@cedarloom/shared/ranks';
import { CHILDREN, judgeOf, type Candidate } from './judges.mts';
import { ENTRY } from './queue.mts';
import { isObject } from '@cedarloom/shared/is-object';

type Env = Record<string, string | undefined>;
type Doc = Record<string, unknown>;

// The variants a run on Codex or Antigravity takes: no-plugins and no-rules switch off a layer of Claude Code's harness, and a version
// loads through Claude Code's --plugin-dir.
export const ANY_AGENT: Variant[] = ['full', 'no-review', 'no-recheck'];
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

// The settings no configuration changes, with every setting under them: the guards, the sandbox and what a worker may do, what the watcher
// does and when, who is asked or told, the forge and its labels, the settings of other repositories, and a file's schema and comments. In a bench nothing merges, releases or asks.
export const REFUSED = ['features.guard', 'guard', 'workerPermissionMode', 'sandbox', 'sandboxDomains', 'sandboxNetwork', 'sandboxRuntime', 'dispatchWorkflows', 'watch', 'maxWorkers', 'caps', 'autonomy', 'mergeHours', 'resumeOnReply', 'stacks', 'notify', 'providers', 'labels', 'bench', 'owners', 'repos', '$schema'];

// Why settings are none a configuration may name, undefined where they are: no object, one of REFUSED, or what the user config's check says.
function settingsRefusal(settings: unknown): string | undefined {
  if (!isObject(settings)) return 'must be an object of the settings that differ from your config';
  const paths = REFUSED.filter((path) => path.split('.').reduce<unknown>((at, key) => (isObject(at) ? at[key] : undefined), settings) !== undefined);
  if (paths.length) return `${paths.join(', ')}: a bench takes ${paths.length === 1 ? 'it' : 'them'} from your config alone`;
  let comment = false;
  JSON.stringify(settings, (key, value: unknown) => { comment ||= key.startsWith('//'); return value; });
  if (comment) return '// comments would name a configuration of their own: leave them out';
  const errors = userErrors(settings);
  return errors.length ? errors.join('; ') : undefined;
}

// The keys a suite file takes, at each level.
const SUITE_KEYS = ['schemaVersion', 'name', 'configurations', 'tasks', 'risk', 'tokenCap'];
const CONFIGURATION_KEYS = ['agent', 'model', 'effort', 'variant', 'review', 'version', 'flow', 'settings', 'tokenCap'];
const REVIEW_KEYS = ['agent', 'model', 'effort'];
const TASK_KEYS = ['title', 'heading', 'repo', 'prompt', 'install', 'successCriteria', 'startingRepoRefs', 'mergeRef', 'referencePaths', 'tags'];
// The refusal of the keys of value that are none of keys, undefined without one.
function strangeKeys(value: unknown, keys: string[]): string | undefined {
  const strange = isObject(value) ? Object.keys(value).filter((key) => !keys.includes(key)) : [];
  return strange.length ? `${strange.map((key) => escaped(key)).join(', ')}: not a key here` : undefined;
}

// A configuration of a suite file, checked; throws why it is none, the message after its place in the file.
export function configurationOf(c: unknown): Configuration {
  const refuse = (why: string) => new Error(why);
  const strange = strangeKeys(c, CONFIGURATION_KEYS);
  if (strange !== undefined) throw refuse(`.${strange}`);
  if (!isObject(c) || !isAgent(c['agent']) || !text(c['model'])) throw refuse(`: must hold agent (${AGENTS.join(', ')}) and model`);
  const variant = c['variant'] ?? 'full';
  if (!VARIANTS.includes(variant as Variant)) throw refuse(`.variant: must be one of ${VARIANTS.join(', ')}`);
  if (c['version'] !== undefined && !(typeof c['version'] === 'string' && VERSION.test(c['version']))) throw refuse(`.version: ${VERSION_RULE}`);
  if (!HOSTS[c['agent']].workerSettings && (!ANY_AGENT.includes(variant as Variant) || c['version'] !== undefined)) throw refuse(`: ${String(c['agent'])} runs the variants ${ANY_AGENT.slice(0, -1).join(', ')} and ${ANY_AGENT.at(-1)} without a version, as the others switch Claude Code's harness`);
  try { workerOf({ agent: c['agent'], model: c['model'] as string, effort: c['effort'] as string | undefined }); } catch (e) { throw refuse(`: ${(e as Error).message.replace(/^usage: /, '')}`); }
  const strangeReview = strangeKeys(c['review'], REVIEW_KEYS);
  if (strangeReview !== undefined) throw refuse(`.review.${strangeReview}`);
  const review = reviewerOf(c['review']);
  if (c['review'] !== undefined && review === undefined) throw refuse(`.review: must hold agent (${AGENTS.join(', ')}), model and effort as a configuration does`);
  if (review !== undefined && variant === 'no-review') throw refuse(': no-review runs no reviewer for review to name');
  const flowed = flowRefusal(c['flow'], variant, c['version']);
  if (flowed) throw refuse(`.flow: ${flowed}`);
  const set = c['settings'] === undefined ? undefined : settingsRefusal(c['settings']);
  if (set !== undefined) throw refuse(`.settings: ${set}`);
  const settings = c['settings'] as Doc | undefined, models = settings?.['models'];
  if (review !== undefined && isObject(models) && models['review'] !== undefined) throw refuse('.settings: models.review is what review names: give one of them');
  if (variant === 'no-rules' && isObject(settings?.['features']) && settings['features']['rules'] !== undefined) throw refuse('.settings: features.rules is what no-rules turns off');
  if (c['tokenCap'] !== undefined && !isCap(c['tokenCap'])) throw refuse('.tokenCap: must be a whole number of tokens above 0');
  return { agent: c['agent'], model: c['model'], ...(c['effort'] === undefined ? {} : { effort: c['effort'] }), variant, ...(review === undefined ? {} : { review }), ...(c['version'] === undefined ? {} : { version: c['version'] }), ...(c['flow'] === undefined ? {} : { flow: c['flow'] }), ...(settings === undefined || !leavesOf(settings).length ? {} : { settings }), ...(c['tokenCap'] === undefined ? {} : { tokenCap: c['tokenCap'] }) } as Configuration;
}

// The suite of doc, checked; throws naming each wrong field.
export function suiteOf(doc: unknown, file: string): Suite {
  const found: string[] = [];
  if (!isObject(doc)) throw new Error(`${file}: a suite is a JSON object with schemaVersion, name, configurations and tasks`);
  if (doc['schemaVersion'] !== 1) found.push('schemaVersion: must be 1');
  const strange = strangeKeys(doc, SUITE_KEYS);
  if (strange !== undefined) found.push(strange);
  if (!text(doc['name'])) found.push('name: must be a non-empty text');
  const configurations: Configuration[] = [];
  if (!Array.isArray(doc['configurations']) || !doc['configurations'].length) found.push('configurations: must be a non-empty list');
  else for (const [i, c] of doc['configurations'].entries()) {
    const at = `configurations[${i}]`;
    let configuration: Configuration;
    try { configuration = configurationOf(c); } catch (e) { found.push(`${at}${(e as Error).message}`); continue; }
    if (configurations.some((o) => sameConfiguration(o, configuration))) found.push(`${at}: ${labelOf(configuration)} is named twice`);
    else configurations.push(configuration);
  }
  const tasks: Task[] = [];
  if (!Array.isArray(doc['tasks']) || !doc['tasks'].length) found.push('tasks: must be a non-empty list');
  else for (const [i, t] of doc['tasks'].entries()) {
    const at = `tasks[${i}]`;
    const texts = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every(text);
    const strangeTask = strangeKeys(t, TASK_KEYS);
    if (strangeTask !== undefined) { found.push(`${at}.${strangeTask}`); continue; }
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
  // A tag of no class would leave its task without one.
  const unknown = tasks.flatMap((t) => t.tags.filter((tag) => tag.startsWith('risk:') && !RISKS.includes(tag.slice('risk:'.length) as Risk)).map((tag) => `${t.title}: ${tag}`));
  if (unknown.length) found.push(`tags: a risk: tag must name one of ${RISKS.join(', ')}, not ${unknown.join(', ')}`);
  const cap = doc['tokenCap'] ?? TOKEN_CAP;
  if (!isCap(cap)) found.push('tokenCap: must be a whole number of tokens above 0');
  if (found.length) throw new Error(`${file}: ${found.join('; ')}`);
  return { name: doc['name'] as string, configurations, tasks, tokenCap: cap as number, ...(doc['risk'] === undefined ? {} : { risk: doc['risk'] as Risk }) };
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
// The reviewer and judge of a run's final diff on builder: the first review candidate a judge call can run, and the judge role's first
// candidate on another vendor than builder (else its first), each a child run: a batch provider's judge answers no single call.
// findingsLeft runs neither unless both exist.
export function diffReviewers(models: { review: ({ candidates: Candidate[] } | { command: string })[]; judge: { candidates: Candidate[] } }, builder: Agent): { reviewer: Candidate | undefined; judge: Candidate | undefined } {
  const child = (candidates: Candidate[]) => ({ candidates: candidates.filter((c) => Object.hasOwn(CHILDREN, c.agent)) });
  const reviewer = judgeOf(child(models.review.flatMap((r) => ('candidates' in r ? r.candidates : []))), null);
  const judge = judgeOf(child(models.judge.candidates), builder);
  return { reviewer, judge };
}

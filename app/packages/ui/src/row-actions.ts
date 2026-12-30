import {
  type AttentionReads,
  CliFix,
  type Finding,
  loginCommand,
  type OwnerSteps,
  QuestionLetter,
  RepoName,
} from '@cedarloom/core';
import type { CompareRow } from './config-rows.ts';
import type { Links } from './github-page.ts';
import type { components } from './openapi.d.ts';

type Pull = Pick<
  components['schemas']['WatcherOverview']['pullRequests'][number],
  'repo' | 'number' | 'url' | 'checks' | 'mergeState' | 'needsOwner' | 'capped'
>;
type FixLabel = 'start' | 'poll' | 'apply' | 'cap';
type OwnerLabel = 'merge' | 'rulesets' | 'open' | 'answer';

/** The action control a warning or table row offers: a CLI fix, the CLI update, which restarts the app at the new version,
 *  an owner-only link to the host, a command to run in a terminal, manual guidance, or none. */
export type RowFix =
  | { kind: 'cli'; fix: CliFix; label: FixLabel }
  | { kind: 'update' }
  | { kind: 'owner'; url: string; label: OwnerLabel }
  | { kind: 'command'; line: string }
  | { kind: 'guide'; text: string; label: 'hooks' }
  | null;

// The login a check or a step waits for, by what it says.
const loginFix = (said: string): RowFix => {
  const line = loginCommand(said);
  return line === null ? null : { kind: 'command', line };
};

const SIMPLE_CLI = new Map<string, RowFix>([
  ['update', { kind: 'update' }],
  ['start', { kind: 'cli', fix: { kind: 'watcher-start' }, label: 'start' }],
  ['poll', { kind: 'cli', fix: { kind: 'watcher-poll' }, label: 'poll' }],
]);

const validatedFix = (input: unknown, label: FixLabel): RowFix => {
  const parsed = CliFix.safeParse(input);
  return parsed.success ? { kind: 'cli', fix: parsed.data, label } : null;
};

const parseCliCommand = (argv: readonly string[]): RowFix => {
  const [program, sub, a, b, c] = argv;
  if (program !== 'cedarloom') return null;
  if (argv.length === 2) return SIMPLE_CLI.get(sub ?? '') ?? null;
  if (argv.length === 5 && sub === 'config' && a === 'set') {
    return validatedFix({ kind: 'config-set', key: b, value: c }, 'apply');
  }
  return null;
};

/** The fix or owner action for a health/doctor check; passed, skipped and advice checks show no button. */
export const checkFix = (check: { id: string; status: string; detail: string }, links: Links): RowFix => {
  if (check.status !== 'fail' && check.status !== 'warn') return null;
  const login = loginFix(check.detail);
  if (login !== null) return login;
  if (check.id === 'plugin') return { kind: 'update' };
  if (check.id === 'watcher') return { kind: 'cli', fix: { kind: 'watcher-start' }, label: 'start' };
  if (check.id.startsWith('hooks:')) return { kind: 'guide', text: check.detail, label: 'hooks' };
  if (check.id.startsWith('ruleset:')) {
    const repo = check.id.slice('ruleset:'.length);
    const url = RepoName.safeParse(repo).success ? links.rules(repo) : null;
    return url === null ? null : { kind: 'owner', url, label: 'rulesets' };
  }
  return null;
};

/** The fix or manual guidance for a `cedarloom config compare` row; matching rows show no button. */
export const configRowFix = (row: CompareRow): RowFix => {
  if (row.state === 'match' || row.fix === undefined) return null;
  const cli = parseCliCommand(row.fix.trim().split(/\s+/));
  if (cli !== null) return cli;
  if (row.key === 'hooks') return { kind: 'guide', text: row.fix, label: 'hooks' };
  return null;
};

const stepTargetUrl = (step: OwnerSteps['steps'][number], links: Links): string | null => {
  if ('page' in step) return step.page;
  return links.reference(step.target, step.kind === 'merge' ? 'pullRequest' : 'item');
};

/** The action for an owner step from `cedarloom todo --json`: the login it waits for, CLI fix when allowlisted, else its host's page. */
export const ownerStepFix = (step: OwnerSteps['steps'][number], links: Links): RowFix => {
  const login = loginFix(step.reason);
  if (login !== null) return login;
  // A question without lettered options has no button here: the owner answers it in words on its host page.
  const { question } = step;
  const inWords = question !== undefined && !question.options.some((o) => QuestionLetter.safeParse(o.letter).success);
  if (!inWords && 'command' in step) {
    const cli = parseCliCommand(step.command);
    if (cli !== null) return cli;
  }
  const byKind: OwnerLabel = step.kind === 'merge' ? 'merge' : 'open';
  const label: OwnerLabel = inWords ? 'answer' : byKind;
  const url = stepTargetUrl(step, links);
  return url === null ? null : { kind: 'owner', url, label };
};

/** The action for a pull request: double cap if capped, open to merge if ready, open if needs-owner, else none. */
export const pullFix = (pull: Pull): RowFix => {
  if (pull.capped) {
    const parsed = CliFix.safeParse({ kind: 'cap-double', task: `${pull.repo}#${String(pull.number)}` });
    return parsed.success ? { kind: 'cli', fix: parsed.data, label: 'cap' } : null;
  }
  if (pull.checks === 'success' && pull.mergeState === 'clean') {
    return { kind: 'owner', url: pull.url, label: 'merge' };
  }
  if (pull.needsOwner !== null) return { kind: 'owner', url: pull.url, label: 'open' };
  return null;
};

const stringOf = (params: Finding['params'], key: string): string =>
  typeof params[key] === 'string' ? params[key] : '';

/** An owner step as an attention item names it: its kind, then its target where it has one. */
export const stepName = ({ kind, target }: OwnerSteps['steps'][number]): string =>
  target === '' ? kind : `${kind} ${target}`;

const ownerStepAttentionFix = (stepText: string, steps: OwnerSteps | null, links: Links): RowFix => {
  const matched = steps?.steps.find((one) => stepName(one) === stepText);
  if (matched !== undefined) return ownerStepFix(matched, links);
  const space = stepText.indexOf(' ');
  if (space === -1) return null;
  const kind = stepText.slice(0, space);
  const target = stepText.slice(space + 1);
  const url = links.reference(target, kind === 'merge' ? 'pullRequest' : 'item');
  return url === null ? null : { kind: 'owner', url, label: kind === 'merge' ? 'merge' : 'open' };
};

const cappedAttentionFix = (at: string): RowFix => {
  const match = /^([\w.-]+(?:\/[\w.-]+)+)\s+#(\d+)/.exec(at);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  const parsed = CliFix.safeParse({ kind: 'cap-double', task: `${match[1]}#${match[2]}` });
  return parsed.success ? { kind: 'cli', fix: parsed.data, label: 'cap' } : null;
};

const pullAttentionFix = (pull: string, overview: AttentionReads['overview'], links: Links): RowFix => {
  const found = overview?.pullRequests.find(
    ({ repo, number }) => `${repo}#${String(number)}`.toLowerCase() === pull.toLowerCase(),
  );
  const url = found?.url ?? links.reference(pull, 'pullRequest');
  return url === null ? null : { kind: 'owner', url, label: 'open' };
};

/** The fix or owner action for a Home attention problem or warning; items without a fix return null. */
export const attentionFix = (
  item: Finding,
  reads: Pick<AttentionReads, 'overview' | 'steps'>,
  links: Links,
): RowFix => {
  if (item.code === 'attention.watcher-stopped') return { kind: 'cli', fix: { kind: 'watcher-start' }, label: 'start' };
  if (item.code === 'attention.poll-stale') return { kind: 'cli', fix: { kind: 'watcher-poll' }, label: 'poll' };
  if (item.code === 'attention.check-failed' || item.code === 'attention.check-warned') {
    return checkFix(
      { id: stringOf(item.params, 'check'), status: 'fail', detail: stringOf(item.params, 'detail') },
      links,
    );
  }
  if (item.code === 'attention.pull-needs-owner')
    return pullAttentionFix(stringOf(item.params, 'pull'), reads.overview, links);
  if (item.code === 'attention.owner-step')
    return ownerStepAttentionFix(stringOf(item.params, 'step'), reads.steps, links);
  if (item.code === 'attention.job-capped') return cappedAttentionFix(stringOf(item.params, 'at'));
  return null;
};

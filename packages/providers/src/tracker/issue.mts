// Issue operations over the configured IssueProvider (packages/contracts/src/tracker.mts): view, edit, split, block and claim.
// Usage: node issue.mts view <ref> [--json]
//        node issue.mts edit <ref> [--title <text>] [--body <text> | --body-file <file>] [--add-label <name>]... [--remove-label <name>]... [--milestone <name> | --clear-milestone] [--json]
//        node issue.mts split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json]
//        node issue.mts block <ref> <blocker> [--remove] [--json]
//        node issue.mts claim <ref> --owner <name> [--json]
//        node issue.mts claim release --owner <name> [--repo <repo>] [--json]
// <ref>: <repo>#<n> (owner/repo#n, group/sub/project#n, org/project/repo#n) or <KEY>-<n> (Linear/Jira key).
// <blocker>: <ref>, or a bare issue number in the same repository.
// Exit 0 ok, 1 provider or runtime error, 2 bad input or guard refusal.
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { printableJson } from '@cedarloom/shared/child';
import { claimAuthors, claimComment, claimOf, OWNER, releaseComment } from '@cedarloom/shared/claim';
import { hookSettings, originRepo, ownerOnlyLabel, readyClass, riskLabel, resolveConfig, type Guarded, type OwnerLabels } from '@cedarloom/config/config';
import { report } from '@cedarloom/shared/failure';
import { help } from '@cedarloom/shared/help';
import { logReady, readyDecision } from '@cedarloom/config/ready-label';
import { bodyChange, KEEPS_TEXT, logBodyEdit, logRemoval } from '@cedarloom/config/removal-log';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { hosted, runner } from '../registry.mts';
import { ownerLabels, quickCategory } from '@cedarloom/config/guard-calls';
import { guardOn, lockFile } from '@cedarloom/config/guard-lock';
import { held, holding, onlyHeld, passingFor } from '@cedarloom/config/guard-names';
import { passedBy, ruleHolds, type RuleId } from '@cedarloom/config/guard-rules';
import type { IssueProvider } from '@cedarloom/contracts/tracker';
import { fold } from '@cedarloom/shared/fold';
import { writers } from '@cedarloom/shared/precheck';
import { sameRepo } from '@cedarloom/shared/repository';
import { fromOutside, OUTSIDE_LINE } from '@cedarloom/shared/thread';

type IssueRef = { repo: string; number: number; keyForm: boolean };
// session: the label that marks an issue claimed; claims: whose claim comments count, null where the tracker does not tell who wrote one.
type LoadedProvider = { name: string; issues: IssueProvider; session: string; claims: ReturnType<typeof claimAuthors> };
// owners: the owner's labels (packages/config/src/config.mts hookSettings), which issue edit and split never add; null where the config was not
// read, so they add no label. removed and edited record each one in the watcher log.
type GuardPolicy = { guard: boolean; passes: (action: Guarded) => boolean; ready?: ReturnType<typeof hookSettings>['ready']; owners: OwnerLabels | null; removed?: (repo: string, number: number | null, command: string) => void; edited?: (repo: string, number: number, change: string) => void };
type RunDeps = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  provider?: (repo: string) => LoadedProvider;
  guardPolicy?: GuardPolicy;
  // The locked settings file of the guard, this machine's by default.
  lock?: string | undefined;
  print?: (line: string) => void;
  now?: () => Date;
};

const REPO_SEGMENT = /^(?!\.\.?$)[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const HASH_REF = /^([^#]+)#([1-9]\d{0,9})$/;
const KEY_REF = /^([A-Za-z][A-Za-z0-9_]*)-([1-9]\d{0,9})$/;
const BARE_NUMBER = /^[1-9]\d{0,9}$/;
const INVALID_LABEL_CHAR = /[,;\p{Cc}\p{Cf}]/u;

export class BadInput extends Error {}
// A refusal that no other arguments would pass: the guard's, a claim someone else holds, a closed issue or another provider.
class Refused extends BadInput {}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const firstLine = (error: unknown) => {
  const e = error as { stderr?: unknown; message?: unknown };
  return String(e.stderr || e.message || error).trim().split('\n')[0] ?? '';
};
// Remote issue text on its way to the terminal, as JSON.
const printable = (value: unknown) => printableJson(value, 2);
const safeLine = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');
const safeText = (text: string) => text.replace(/\r\n?|[\p{Zl}\p{Zp}]/gu, '\n').replace(/[^\P{Cc}\n\t]|\p{Cf}/gu, '');

function formatRef(repo: string, number: number, keyForm = false): string {
  return keyForm ? `${repo}-${number}` : `${repo}#${number}`;
}

// Parses <repo>#<n> (GitHub, GitLab, Gitea, Forgejo, Azure) or <KEY>-<n> (Linear, Jira).
export function parseRef(raw: string): IssueRef {
  const hash = HASH_REF.exec(raw);
  if (hash) {
    const repo = hash[1] ?? '';
    const number = Number(hash[2]);
    const segments = repo.split('/');
    if (!repo || /\.git$/i.test(repo) || !segments.every((s) => REPO_SEGMENT.test(s))) {
      throw new BadInput(`not an issue reference: ${safeLine(raw)}`);
    }
    return { repo, number, keyForm: false };
  }
  const key = KEY_REF.exec(raw);
  if (key) {
    return { repo: key[1] ?? '', number: Number(key[2]), keyForm: true };
  }
  throw new BadInput(`not an issue reference (<repo>#<n> or <KEY>-<n>): ${safeLine(raw)}`);
}

// Parses a blocker reference: a full <ref>, or a bare issue number in the target issue's repository.
export function parseBlockerRef(raw: string, defaultRepo: string, defaultKeyForm: boolean): IssueRef {
  if (BARE_NUMBER.test(raw)) return { repo: defaultRepo, number: Number(raw), keyForm: defaultKeyForm };
  return parseRef(raw);
}

// Reads an issue draft file: first line (without leading heading #) is the title, remaining lines are the body.
export function parseIssueFile(text: string, source: string): { title: string; body: string } {
  const [first = '', ...rest] = text.replace(/\r\n?/g, '\n').split('\n');
  const title = first.replace(/^#+\s/, '').trim();
  if (!title) throw new BadInput(`${source}: its first line, the title, is empty`);
  const body = rest.join('\n').replace(/^\s*\n/, '').trimEnd();
  return { title, body };
}

// Extracts the issue number from the URL IssueProvider.create returns across all 7 providers.
export function numberFromUrl(url: string, repo: string): number | null {
  const trimmed = url.trim();
  if (BARE_NUMBER.test(trimmed)) return Number(trimmed);
  const keyMatch = new RegExp(`(?:^|/(?:issue|browse)/)${escapeRegex(repo)}-([1-9]\\d*)(?:/|$|\\?|#)`, 'i').exec(trimmed);
  if (keyMatch) return Number(keyMatch[1]);
  const pathMatch = /(?:\/issues\/|\/_workitems\/edit\/)([1-9]\d*)(?:\/|$|\?|#)/.exec(trimmed);
  if (pathMatch) return Number(pathMatch[1]);
  const tailMatch = /\/([1-9]\d*)\/?(?:[?#]|$)/.exec(trimmed);
  return tailMatch ? Number(tailMatch[1]) : null;
}

// Whether a folded label name is one only the owner sets: each while the owner's labels are unknown, none while the label rule is off.
const ownerOnly = (owners: OwnerLabels | null) => (name: string) => held('cedarloom-owner-label') && (owners === null || ownerOnlyLabel(owners, name));

// Whether a folded label name is a risk label, which only the owner removes, in the same way.
const riskOnly = (owners: OwnerLabels | null) => (name: string) => held('cedarloom-owner-label') && (owners === null || riskLabel(owners, name));

function checkLabels(labels: string[], isOwners: ((name: string) => boolean) | null, verb = 'set'): string[] {
  return labels.map((label) => {
    const trimmed = label.trim();
    if (!trimmed || INVALID_LABEL_CHAR.test(trimmed)) throw new BadInput(`invalid label name: ${safeLine(label)}`);
    if (isOwners?.(fold(trimmed))) {
      throw new BadInput(`owner-only label cannot be ${verb} here: ${trimmed} [cedarloom-owner-label]`);
    }
    return trimmed;
  });
}

function defaultProvider(cwd: string, env: NodeJS.ProcessEnv): (repo: string) => LoadedProvider {
  return (repo: string) => {
    const cfg = resolveConfig({ project: cwd, skipProject: true, ...(REPO_NAME.test(repo) ? { repo } : {}), env });
    const name = cfg.providers.issues;
    const { issues, repository } = hosted(cfg.providers, name === 'github' ? { issues: runner() } : undefined);
    return { name, issues, session: cfg.labels.session, claims: claimAuthors(cfg.providers, writers((login) => repository.permission(repo, login))) };
  };
}

function readGuardPolicy(cwd: string, env: NodeJS.ProcessEnv, lock = lockFile()): GuardPolicy {
  const settings = hookSettings(cwd, env, lock);
  // The guard rules the settings switch off or let pass for the hook do not hold here either. One that asks refuses, as nobody is asked here.
  holding((id) => ['refuse', 'ask'].includes(ruleHolds(settings.rules, id).answer));
  const edited: GuardPolicy['edited'] = (repo, number, change) => logBodyEdit(repo, String(number), change, env);
  if (settings.error) return { guard: true, passes: () => false, owners: null, edited };
  return { guard: guardOn(settings.features.guard, lock), passes: settings.passes, ready: settings.ready, owners: settings.owners, removed: (repo, number, command) => logRemoval(repo, String(number ?? 'new'), command, env), edited };
}

// Reads a regular file without hanging on a FIFO or special device.
function readInputFile(path: string): string {
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    if (!fstatSync(fd).isFile()) throw new Error('not a regular file');
    return readFileSync(fd, 'utf8');
  } catch (error) {
    throw new BadInput(`${path}: cannot be read (${firstLine(error)})`);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

const NOT_READY = 'refused by guard: the ready label needs autonomy.actions.ready to pass it for this issue in the user config [cedarloom-ready]';
// The ready label passes where autonomy.actions.ready answers other than ask for the issue at its class (a new issue, number null, counts as
// critical): the passes to record, which the caller records once its other checks pass, as the call runs.
function checkReady(labels: string[], at: { repo: string; number: number | null }, issues: IssueProvider, policy: GuardPolicy, command: string) {
  const { owners } = policy;
  if (!policy.guard || !held('cedarloom-ready') || !labels.length) return [];
  // Without the owner's names any label may be the ready one.
  if (owners === null) throw new Refused(NOT_READY);
  if (!labels.some((l) => owners.ready.includes(fold(l)))) return [];
  const existing = at.number === null ? [] : issues.view(at.repo, at.number).labels.map((l) => l.name);
  const { refused, passes } = readyDecision([{ repo: at.repo.toLowerCase(), n: at.number === null ? null : String(at.number), labels: existing, added: labels }], command, (has, added) => readyClass(owners, has, added), policy.ready ?? (() => ({ answer: 'ask', level: 'none' })));
  if (refused) throw new Refused(NOT_READY);
  return passes;
}

// GitLab's rule texts, loaded for a refusal alone.
const load = createRequire(import.meta.url);
const gitlabGuard = () => load('@cedarloom/tracker-gitlab/guard') as typeof import('@cedarloom/tracker-gitlab/guard');
function checkGitLabBody(body: string, policy: GuardPolicy) {
  if (!policy.guard) return;
  // A tag or pipeline run passes where its action does, as in the guard.
  const blocked = passingFor((id) => { const action = passedBy(id); return action !== undefined && action !== 'removals' && policy.passes(action); }, () => quickCategory(body, policy.passes('removals')));
  if (blocked) throw new Refused(`refused by guard: ${gitlabGuard().TEXTS[blocked].description} [${blocked}]`);
}

// Checks a text that replaces none, and logs a removal it passes. number: the issue it goes to or, for a new one, comes from; null with none.
function checkNewBody(name: string, repo: string, number: number | null, body: string, policy: GuardPolicy, command: string) {
  if (name !== 'gitlab') return;
  checkGitLabBody(body, policy);
  if (policy.guard && policy.passes('removals') && held('gitlab-removal') && onlyHeld('gitlab-removal', () => quickCategory(body, false))) policy.removed?.(repo, number, command);
}
// The same for the texts other scripts of the cedarloom command send, by the settings of the folder they run in.
export function checkSentText(name: string, repo: string, number: number | null, body: string, command: string) {
  const policy = readGuardPolicy(process.cwd(), process.env);
  ownerLabels(policy.owners);
  checkNewBody(name, repo, number, body, policy, command);
}

function checkBodyEdit(name: string, issues: IssueProvider, target: IssueRef, body: string, policy: GuardPolicy) {
  if (!policy.guard) return;
  if (name === 'gitlab') checkGitLabBody(body, policy);
  const allowed = policy.passes('removals'), keeps = KEEPS_TEXT.has(name);
  if (!keeps && !allowed && held(`${name}-body` as RuleId)) throw new Refused(`refused by guard: ${name} issue body edits require autonomy.actions.removals to pass them in the user config [${name}-body]`);
  const was = issues.view(target.repo, target.number).body;
  if (held('outside-line') && fromOutside(was) && !fromOutside(body)) throw new Refused(`refused by guard: the new text leaves out the line ${OUTSIDE_LINE}, which marks another service's text: only the owner removes it, on the page of the issue [outside-line]`);
  if (keeps) policy.edited?.(target.repo, target.number, bodyChange(was, body));
  else if (allowed) policy.removed?.(target.repo, target.number, 'cedarloom issue edit --body');
}

function viewCommand(rest: string[], getProvider: (repo: string) => LoadedProvider, print: (line: string) => void): number {
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: { json: { type: 'boolean' } } });
  } catch (error) {
    throw new BadInput(`${firstLine(error)}; usage: issue view <ref> [--json]`);
  }
  if (parsed.positionals.length !== 1) throw new BadInput('usage: issue view <ref> [--json]');
  const target = parseRef(parsed.positionals[0]!);
  const { name, issues } = getProvider(target.repo);
  const issue = issues.view(target.repo, target.number);
  const comments = issues.comments(target.repo, target.number, false);
  const blockers = issues.blockers(target.repo, target.number, false);
  const ref = formatRef(target.repo, target.number, target.keyForm);
  const payload = {
    provider: name,
    repo: target.repo,
    number: target.number,
    ref,
    state: issue.state,
    stateReason: issue.stateReason,
    title: issue.title,
    body: issue.body,
    labels: issue.labels.map((l) => l.name),
    milestone: issue.milestone,
    createdAt: issue.createdAt,
    updatedAt: issue.updatedAt,
    comments,
    blockers,
  };
  if (parsed.values.json) {
    print(printable(payload));
    return 0;
  }
  const lines = [
    `${ref}: ${safeLine(issue.title)}`,
    `state: ${safeLine(issue.state)}${issue.stateReason ? ` (${safeLine(issue.stateReason)})` : ''}`,
    `labels: ${payload.labels.length ? payload.labels.map(safeLine).join(', ') : 'none'}`,
    ...(issue.milestone ? [`milestone: ${safeLine(issue.milestone)}`] : []),
    ...(blockers.length ? [`blockers: ${blockers.map((b) => `${formatRef(safeLine(b.repo), b.number, target.keyForm)} (${safeLine(b.state)})`).join(', ')}`] : []),
    '',
    safeText(issue.body),
    ...comments.flatMap((c, i) => ['', `--- comment ${i + 1} by ${safeLine(c.author ?? 'unknown')} (${safeLine(c.at)}) ---`, safeText(c.body)]),
  ];
  print(lines.join('\n'));
  return 0;
}

function editCommand(rest: string[], getProvider: (repo: string) => LoadedProvider, policy: GuardPolicy, print: (line: string) => void, env: NodeJS.ProcessEnv): number {
  const usage = 'usage: issue edit <ref> [--title <text>] [--body <text> | --body-file <file>] [--add-label <name>]... [--remove-label <name>]... [--milestone <name> | --clear-milestone] [--json]';
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      strict: true,
      options: {
        title: { type: 'string' },
        body: { type: 'string' },
        'body-file': { type: 'string' },
        'add-label': { type: 'string', multiple: true },
        'remove-label': { type: 'string', multiple: true },
        milestone: { type: 'string' },
        'clear-milestone': { type: 'boolean' },
        json: { type: 'boolean' },
      },
    });
  } catch (error) {
    throw new BadInput(`${firstLine(error)}; ${usage}`);
  }
  if (parsed.positionals.length !== 1) throw new BadInput(usage);
  const { values } = parsed;
  if (values.body !== undefined && values['body-file'] !== undefined) throw new BadInput('use either --body or --body-file, not both');
  if (values.milestone !== undefined && values['clear-milestone']) throw new BadInput('use either --milestone or --clear-milestone, not both');
  if (values.title !== undefined && !values.title.trim()) throw new BadInput('--title cannot be empty');
  if (values.milestone !== undefined && !values.milestone.trim()) throw new BadInput('--milestone cannot be empty; use --clear-milestone to remove it');

  const target = parseRef(parsed.positionals[0]!);
  const addLabels = checkLabels(values['add-label'] ?? [], ownerOnly(policy.owners));
  const removeLabels = checkLabels(values['remove-label'] ?? [], riskOnly(policy.owners), 'removed');
  const body = values['body-file'] !== undefined ? readInputFile(values['body-file']) : values.body;

  const change: { title?: string; body?: string; addLabels?: string[]; removeLabels?: string[]; milestone?: string | null } = {};
  if (values.title !== undefined) change.title = values.title;
  if (body !== undefined) change.body = body;
  if (addLabels.length) change.addLabels = addLabels;
  if (removeLabels.length) change.removeLabels = removeLabels;
  if (values['clear-milestone']) change.milestone = null;
  else if (values.milestone !== undefined) change.milestone = values.milestone;

  if (!Object.keys(change).length) throw new BadInput(`edit requires at least one change; ${usage}`);

  const { name, issues } = getProvider(target.repo);
  const readied = checkReady(addLabels, target, issues, policy, 'cedarloom issue edit --add-label');
  if (body !== undefined) checkBodyEdit(name, issues, target, body, policy);
  for (const pass of readied) logReady(pass, env);
  issues.edit(target.repo, target.number, change);
  const ref = formatRef(target.repo, target.number, target.keyForm);
  if (values.json) {
    print(printable({ provider: name, repo: target.repo, number: target.number, ref, updated: Object.keys(change) }));
  } else {
    print(`${ref}: updated (${Object.keys(change).join(', ')})`);
  }
  return 0;
}

function splitCommand(rest: string[], getProvider: (repo: string) => LoadedProvider, policy: GuardPolicy, print: (line: string) => void, env: NodeJS.ProcessEnv): number {
  const usage = 'usage: issue split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json]';
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      strict: true,
      options: {
        chain: { type: 'boolean' },
        'block-parent': { type: 'boolean' },
        label: { type: 'string', multiple: true },
        json: { type: 'boolean' },
      },
    });
  } catch (error) {
    throw new BadInput(`${firstLine(error)}; ${usage}`);
  }
  if (parsed.positionals.length < 2) throw new BadInput(usage);
  const [rawParent, ...files] = parsed.positionals;
  const parent = parseRef(rawParent!);
  const parentRef = formatRef(parent.repo, parent.number, parent.keyForm);
  const labels = checkLabels(parsed.values.label ?? [], ownerOnly(policy.owners));
  // Read and validate every split file before creating any issue on the tracker.
  const drafts = files.map((file) => parseIssueFile(readInputFile(file), file));

  const { name, issues } = getProvider(parent.repo);
  const readied = checkReady(labels, { repo: parent.repo, number: null }, issues, policy, 'cedarloom issue split --label');
  for (const draft of drafts) checkNewBody(name, parent.repo, parent.number, draft.body, policy, 'cedarloom issue split');
  // Confirm the parent issue exists before creating child issues so a typo leaves no orphan issues behind.
  const parentId = issues.id(parent.repo, parent.number).trim();
  if (!parentId) throw new Error(`no issue id for ${parentRef}`);
  for (const pass of readied) logReady(pass, env);

  const created: { repo: string; number: number | null; ref: string | null; title: string; url: string }[] = [];
  for (const draft of drafts) {
    const url = issues.create(parent.repo, draft.title, labels, draft.body);
    const number = numberFromUrl(url, parent.repo);
    created.push({
      repo: parent.repo,
      number,
      ref: number === null ? null : formatRef(parent.repo, number, parent.keyForm),
      title: draft.title,
      url,
    });
  }

  const blockedBy: { repo: string; number: number; blocker: string }[] = [];
  const childIds = new Map<number, string>();
  const resolveId = (num: number | null, url: string) => {
    if (num === null) throw new Error(`could not determine issue number from created URL: ${safeLine(url)}`);
    const cached = childIds.get(num);
    if (cached !== undefined) return { num, id: cached };
    const id = issues.id(parent.repo, num).trim();
    if (!id) throw new Error(`no issue id for ${formatRef(parent.repo, num, parent.keyForm)}`);
    childIds.set(num, id);
    return { num, id };
  };

  try {
    if (parsed.values.chain && created.length > 1) {
      for (let i = 1; i < created.length; i++) {
        const prev = created[i - 1]!;
        const curr = created[i]!;
        const { num: prevNum, id: prevId } = resolveId(prev.number, prev.url);
        if (curr.number === null) throw new Error(`could not determine issue number from created URL: ${safeLine(curr.url)}`);
        issues.addBlocker(parent.repo, curr.number, prevId);
        blockedBy.push({ repo: parent.repo, number: curr.number, blocker: formatRef(parent.repo, prevNum, parent.keyForm) });
      }
    }
    if (parsed.values['block-parent']) {
      for (const child of created) {
        const { num: childNum, id: childId } = resolveId(child.number, child.url);
        issues.addBlocker(parent.repo, parent.number, childId);
        blockedBy.push({ repo: parent.repo, number: parent.number, blocker: formatRef(parent.repo, childNum, parent.keyForm) });
      }
    }
  } catch (error) {
    const summary = created.map((c) => c.ref ?? safeLine(c.url)).join(', ');
    throw new Error(`${firstLine(error)} (created: ${summary})`);
  }

  if (parsed.values.json) {
    print(printable({
      provider: name,
      parent: { repo: parent.repo, number: parent.number, ref: parentRef },
      created,
      blockedBy,
    }));
  } else {
    for (const item of created) print(item.ref ? `${item.ref} ${safeLine(item.url)}` : safeLine(item.url));
  }
  return 0;
}

function blockCommand(rest: string[], getProvider: (repo: string) => LoadedProvider, print: (line: string) => void): number {
  const usage = 'usage: issue block <ref> <blocker> [--remove] [--json]';
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      strict: true,
      options: {
        remove: { type: 'boolean' },
        json: { type: 'boolean' },
      },
    });
  } catch (error) {
    throw new BadInput(`${firstLine(error)}; ${usage}`);
  }
  if (parsed.positionals.length !== 2) throw new BadInput(usage);
  const target = parseRef(parsed.positionals[0]!);
  const blocker = parseBlockerRef(parsed.positionals[1]!, target.repo, target.keyForm);
  if (sameRepo(target.repo, blocker.repo) && target.number === blocker.number) {
    throw new BadInput('an issue cannot block itself');
  }
  const { name, issues } = getProvider(target.repo);
  const blockerId = issues.id(blocker.repo, blocker.number).trim();
  const blockerRef = formatRef(blocker.repo, blocker.number, blocker.keyForm);
  if (!blockerId) throw new Error(`no issue id for ${blockerRef}`);
  const removed = parsed.values.remove === true;
  if (removed) issues.removeBlocker(target.repo, target.number, blockerId);
  else issues.addBlocker(target.repo, target.number, blockerId);

  const targetRef = formatRef(target.repo, target.number, target.keyForm);
  if (parsed.values.json) {
    print(printable({
      provider: name,
      repo: target.repo,
      number: target.number,
      ref: targetRef,
      blocker: { repo: blocker.repo, number: blocker.number, ref: blockerRef, id: blockerId },
      removed,
    }));
  } else {
    print(`${targetRef}: ${removed ? 'unblocked from' : 'blocked by'} ${blockerRef}`);
  }
  return 0;
}

const NO_CLAIMS = (name: string) => `claim needs an issue provider that tells who may write to the repository, not ${name}`;
const sameLabel = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
// The owner and heartbeat of n's claim since its session label was last added; null with none, or where the label's time is unread.
function claimed(issues: IssueProvider, repo: string, n: number, session: string, counts: NonNullable<LoadedProvider['claims']>): { owner: string; at: string } | null {
  const labelled = issues.events(repo, n, false).filter((e) => e.event === 'labeled' && e.label !== null && sameLabel(e.label, session)).at(-1)?.at;
  return labelled === undefined ? null : claimOf(issues.comments(repo, n, false), labelled, counts);
}

// claim <ref> --owner <name>: sets the session label and posts the owner's claim comment; again, it is the heartbeat. An issue another
// owner or the watcher holds is refused. Not atomic: two claims in the same moment may both pass.
// claim release --owner <name> [--repo <repo>]: removes the label from each open issue of the repository (by default the clone's) whose newest claim is the owner's.
function claimCommand(rest: string[], getProvider: (repo: string) => LoadedProvider, print: (line: string) => void, now: () => Date, here: () => string | undefined): number {
  const release = rest[0] === 'release';
  const usage = 'usage: claim <ref> --owner <name> [--json] | claim release --owner <name> [--repo <repo>] [--json]';
  let parsed;
  try {
    parsed = parseArgs({ args: release ? rest.slice(1) : rest, allowPositionals: true, strict: true, options: { owner: { type: 'string' }, json: { type: 'boolean' }, ...(release ? { repo: { type: 'string' } } : {}) } });
  } catch (error) {
    throw new BadInput(`${firstLine(error)}; ${usage}`);
  }
  const { owner, repo: named, json } = parsed.values as { owner?: string; repo?: string; json?: boolean };
  if (named !== undefined) parseRef(`${named}#1`);
  if (owner === undefined || !OWNER.test(owner)) throw new BadInput(`--owner needs a name of letters, digits, . _ - (at most 64); ${usage}`);
  if (parsed.positionals.length !== (release ? 0 : 1)) throw new BadInput(usage);
  if (release) {
    const repo = named ?? here();
    if (!repo) throw new BadInput('no repository here: pass --repo');
    const { name, issues, session, claims } = getProvider(repo);
    if (!claims) throw new Refused(NO_CLAIMS(name));
    const released: string[] = [];
    // shortcut: the newest 100 claimed issues only; run it again once a repository keeps more.
    for (const { number } of issues.list(repo, { state: 'open', label: session, limit: 100 })) {
      if (claimed(issues, repo, number, session, claims)?.owner !== owner) continue;
      issues.removeLabel(repo, number, session);
      issues.comment(repo, number, releaseComment(owner));
      released.push(formatRef(repo, number, !repo.includes('/')));
    }
    if (json) print(printable({ provider: name, owner, released }));
    else print(released.length ? released.map((r) => `${r}: released`).join('\n') : `no claim of ${owner} in ${repo}`);
    return 0;
  }
  const target = parseRef(parsed.positionals[0]!);
  const ref = formatRef(target.repo, target.number, target.keyForm);
  const { name, issues, session, claims } = getProvider(target.repo);
  if (!claims) throw new Refused(NO_CLAIMS(name));
  const issue = issues.view(target.repo, target.number);
  if (issue.state !== 'OPEN') throw new Refused(`${ref} is not open`);
  const held = issue.labels.some((l) => sameLabel(l.name, session));
  const last = held ? claimed(issues, target.repo, target.number, session, claims) : null;
  if (held && last?.owner !== owner) throw new Refused(`${ref} is claimed by ${last ? safeLine(last.owner) : 'the watcher or a session without an owner'}`);
  if (!held) issues.addLabel(target.repo, target.number, session);
  const at = now();
  issues.comment(target.repo, target.number, claimComment(owner, at));
  if (json) print(printable({ provider: name, repo: target.repo, number: target.number, ref, owner, at: at.toISOString() }));
  else print(`${ref}: claimed by ${owner} at ${at.toISOString()}`);
  return 0;
}

export function runIssue(argv: string[], deps: RunDeps = {}): number {
  const [command, ...rest] = argv;
  const cwd = deps.cwd ?? process.cwd();
  const env = deps.env ?? process.env;
  const getProvider = deps.provider ?? defaultProvider(cwd, env);
  const policy = deps.guardPolicy ?? readGuardPolicy(cwd, env, deps.lock);
  ownerLabels(policy.owners);
  const print = deps.print ?? console.log;
  switch (command) {
    case 'view': return viewCommand(rest, getProvider, print);
    case 'edit': return editCommand(rest, getProvider, policy, print, env);
    case 'split': return splitCommand(rest, getProvider, policy, print, env);
    case 'block': return blockCommand(rest, getProvider, print);
    case 'claim': return claimCommand(rest, getProvider, print, deps.now ?? (() => new Date()), () => originRepo(cwd));
    default:
      throw new BadInput('usage: issue view <ref> [--json] | edit <ref> [options] | split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json] | block <ref> <blocker> [--remove] [--json] | claim <ref> --owner <name> [--json] | claim release --owner <name> [--repo <repo>] [--json]');
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const wantsHelp = argv[0] === '--help' || argv[0] === '-h' || argv[1] === '--help' || argv[1] === '-h';
  if (!help(import.meta.url, wantsHelp ? ['--help'] : argv)) {
    try {
      process.exitCode = runIssue(argv);
    } catch (error) {
      report(error, error instanceof BadInput && !(error instanceof Refused));
      console.error(safeLine(firstLine(error)));
      process.exitCode = error instanceof BadInput ? 2 : 1;
    }
  }
}

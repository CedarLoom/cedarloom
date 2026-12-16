// Issue operations over the configured IssueProvider (contract.mts): view, edit, split and block.
// Usage: node issue.mts view <ref> [--json]
//        node issue.mts edit <ref> [--title <text>] [--body <text> | --body-file <file>] [--add-label <name>]... [--remove-label <name>]... [--milestone <name> | --clear-milestone] [--json]
//        node issue.mts split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json]
//        node issue.mts block <ref> <blocker> [--remove] [--json]
// <ref>: <repo>#<n> (owner/repo#n, group/sub/project#n, org/project/repo#n) or <KEY>-<n> (Linear/Jira key).
// <blocker>: <ref>, or a bare issue number in the same repository.
// Exit 0 ok, 1 provider or runtime error, 2 bad input or refused label.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveConfig } from '../../core/config.mts';
import { help } from '../../core/help.mts';
import { hosted, REPO_NAME, standalone } from '../../core/registry.mts';
import type { IssueProvider } from './contract.mts';

export type IssueRef = { repo: string; number: number; keyForm: boolean };
export type LoadedProvider = { name: string; issues: IssueProvider };
export type RunDeps = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  provider?: (repo: string) => LoadedProvider;
  print?: (line: string) => void;
};

// Owner-only labels that only the repository owner sets; never added through issue edit or split.
const OWNER_LABELS = new Set(['cl:removal-ok', 'cl:plan-accepted', 'cl:uncapped']);
const REPO_SEGMENT = /^(?!\.\.?$)[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const HASH_REF = /^([^#]+)#([1-9]\d{0,9})$/;
const KEY_REF = /^([A-Za-z][A-Za-z0-9_]*)-([1-9]\d{0,9})$/;
const BARE_NUMBER = /^[1-9]\d{0,9}$/;

export class BadInput extends Error {}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const firstLine = (error: unknown) => {
  const e = error as { stderr?: unknown; message?: unknown };
  return String(e.stderr || e.message || error).trim().split('\n')[0] ?? '';
};
// Escapes DEL, C1 controls and bidirectional marks in JSON output so remote issue text cannot rewrite a terminal.
const printable = (value: unknown) =>
  JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const safeLine = (text: string) => text.replace(/[\p{Cc}\p{Cf}]/gu, ' ');
const safeText = (text: string) => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');

export function formatRef(repo: string, number: number, keyForm = false): string {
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
  const keyMatch = new RegExp(`(?:^|/)${escapeRegex(repo)}-([1-9]\\d*)(?:/|$|\\?|#)`, 'i').exec(trimmed);
  if (keyMatch) return Number(keyMatch[1]);
  const pathMatch = /(?:\/issues\/|\/_workitems\/edit\/)([1-9]\d*)(?:\/|$|\?|#)/.exec(trimmed);
  if (pathMatch) return Number(pathMatch[1]);
  const tailMatch = /\/([1-9]\d*)(?:\/|$|\?|#)/.exec(trimmed);
  return tailMatch ? Number(tailMatch[1]) : null;
}

function checkLabels(labels: string[], checkOwner: boolean): string[] {
  for (const label of labels) {
    if (!label.trim() || label.includes(',')) throw new BadInput(`invalid label name: ${safeLine(label)}`);
    if (checkOwner && OWNER_LABELS.has(label.toLowerCase())) {
      throw new BadInput(`owner-only label cannot be set here: ${label}`);
    }
  }
  return labels;
}

function defaultProvider(cwd: string, env: NodeJS.ProcessEnv): (repo: string) => LoadedProvider {
  return (repo: string) => {
    const cfg = resolveConfig({ project: cwd, ...(REPO_NAME.test(repo) ? { repo } : {}), env });
    const name = cfg.providers.issues;
    const { issues } = hosted(cfg.providers, name === 'github' ? { issues: standalone() } : undefined);
    return { name, issues };
  };
}

function readInputFile(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    throw new BadInput(`${path}: cannot be read (${firstLine(error)})`);
  }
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
    ...(blockers.length ? [`blockers: ${blockers.map((b) => `${safeLine(b.repo)}#${b.number} (${safeLine(b.state)})`).join(', ')}`] : []),
    '',
    safeText(issue.body),
    ...comments.flatMap((c, i) => ['', `--- comment ${i + 1} by ${safeLine(c.author ?? 'unknown')} (${safeLine(c.at)}) ---`, safeText(c.body)]),
  ];
  print(lines.join('\n'));
  return 0;
}

function editCommand(rest: string[], getProvider: (repo: string) => LoadedProvider, print: (line: string) => void): number {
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
  const addLabels = checkLabels(values['add-label'] ?? [], true);
  const removeLabels = checkLabels(values['remove-label'] ?? [], false);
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
  issues.edit(target.repo, target.number, change);
  const ref = formatRef(target.repo, target.number, target.keyForm);
  if (values.json) {
    print(printable({ provider: name, repo: target.repo, number: target.number, ref, updated: Object.keys(change) }));
  } else {
    print(`${ref}: updated (${Object.keys(change).join(', ')})`);
  }
  return 0;
}

function splitCommand(rest: string[], getProvider: (repo: string) => LoadedProvider, print: (line: string) => void): number {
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
  const labels = checkLabels(parsed.values.label ?? [], true);
  // Read and validate every split file before creating any issue on the tracker.
  const drafts = files.map((file) => parseIssueFile(readInputFile(file), file));

  const { name, issues } = getProvider(parent.repo);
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
  const resolveId = (num: number | null, url: string) => {
    if (num === null) throw new Error(`could not determine issue number from created URL: ${safeLine(url)}`);
    const id = issues.id(parent.repo, num).trim();
    if (!id) throw new Error(`no issue id for ${formatRef(parent.repo, num, parent.keyForm)}`);
    return { num, id };
  };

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

  if (parsed.values.json) {
    print(printable({
      provider: name,
      parent: { repo: parent.repo, number: parent.number, ref: formatRef(parent.repo, parent.number, parent.keyForm) },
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
  if (target.repo.toLowerCase() === blocker.repo.toLowerCase() && target.number === blocker.number) {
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

export function runIssue(argv: string[], deps: RunDeps = {}): number {
  const [command, ...rest] = argv;
  const cwd = deps.cwd ?? process.cwd();
  const env = deps.env ?? process.env;
  const getProvider = deps.provider ?? defaultProvider(cwd, env);
  const print = deps.print ?? console.log;
  switch (command) {
    case 'view': return viewCommand(rest, getProvider, print);
    case 'edit': return editCommand(rest, getProvider, print);
    case 'split': return splitCommand(rest, getProvider, print);
    case 'block': return blockCommand(rest, getProvider, print);
    default:
      throw new BadInput('usage: issue view <ref> [--json] | edit <ref> [options] | split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json] | block <ref> <blocker> [--remove] [--json]');
  }
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const argv = process.argv.slice(2);
  const wantsHelp = argv[0] === '--help' || argv[0] === '-h' || argv[1] === '--help' || argv[1] === '-h';
  if (!help(import.meta.url, wantsHelp ? ['--help'] : argv)) {
    try {
      process.exitCode = runIssue(argv);
    } catch (error) {
      console.error(`issue: ${safeLine(firstLine(error))}`);
      process.exitCode = error instanceof BadInput ? 2 : 1;
    }
  }
}

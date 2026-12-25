// Standalone backlog cleanup helper: local ledger, multi-tracker fetch and approved apply, multi-model panel, spec reply parser, ready-check and CedarLoom mode detector.
// Usage: node backlog.mts fetch <repo-or-target> [--tracker gh|glab|tea|fj|az|acli|pasted] [--state open|closed|all] [--from <file>] [--trusted-only]
//        node backlog.mts apply --plan <file> [--tracker gh|glab|tea|fj|az|acli|pasted] [--apply]
//        node backlog.mts panel <verdict file> <verdict file>...
//        node backlog.mts spec <reply file>
//        node backlog.mts ready-check <body file> [--json]
//        node backlog.mts risk-label <body file> [--ticket <json file>] [--repo-labels <json file>] [--issue <owner/repo#n | KEY-n>] [--tracker <name>]
//        node backlog.mts mode [--json]
//        node backlog.mts --help
// Exit 0 ok, 1 refused, incomplete fetch, rate limit, skipped/failed apply, spec rewrite or failed ready-check, 2 bad input, 3 unexpected failure.
import { execFileSync } from 'node:child_process';
import { closeSync, constants, fstatSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { detectMode } from '../../../lib/detect.mts';
import { executable, gitArgs, gitOptions, openNoFollow } from '../../../lib/git.mts';
import { help } from '@cedarloom/shared/help';
import { isMain } from '../../../lib/main.mts';
import { RISK_LABEL_USAGE, formatCommand, labelCall, namesRiskLabel, normalizeLabels, riskLabelCommand, riskPrefix, ticketLabels } from '../../../lib/labels.mts';
import { Refused, prepareLocalFolder } from '../../../lib/local-folder.mts';
import { shown } from '@cedarloom/shared/prose';
import { BadInput, printable, readRegularFile, readyCommand } from '../../../lib/ready-check.mts';
import { crossSpawn } from '../../../lib/start.mts';

const TRACKERS = ['gh', 'glab', 'tea', 'fj', 'az', 'acli', 'pasted'] as const;
const STATES = ['open', 'closed', 'all'] as const;
const KINDS = ['comment', 'edit', 'labels', 'defer', 'milestone', 'close', 'reopen', 'blocked-by'] as const;
const REASONS = ['completed', 'not planned', 'duplicate'] as const;
const STATUSES = ['not implemented', 'partial', 'on default branch', 'released', 'implemented differently', 'obsolete', 'cannot reproduce', 'unknown'] as const;
const CRITERIA = ['goal', 'checks', 'scope', 'context'] as const;
const DEFAULT_DEFER_LABEL = 'deferred';

type TrackerKind = (typeof TRACKERS)[number];
type IssueStateFilter = (typeof STATES)[number];
type ActionKind = (typeof KINDS)[number];
type CloseReason = (typeof REASONS)[number];

type ToolRunner = (program: string, args: readonly string[], input?: string) => string;

interface Action {
  readonly id: string;
  readonly issue: number;
  readonly kind: ActionKind;
  readonly updatedAt: string;
  readonly approved?: boolean | undefined;
  readonly body?: string | undefined;
  readonly title?: string | undefined;
  readonly add?: readonly string[] | undefined;
  readonly remove?: readonly string[] | undefined;
  readonly label?: string | undefined;
  readonly milestone?: string | null | undefined;
  readonly reason?: CloseReason | undefined;
  readonly duplicateOf?: number | undefined;
  readonly note?: string | undefined;
  readonly blocker?: number | string | undefined;
  readonly unblock?: boolean | undefined;
}

interface Plan {
  readonly id: string;
  readonly repo: string;
  readonly tracker?: TrackerKind | undefined;
  readonly actions: readonly Action[];
}

interface LogEntry {
  readonly plan: string;
  readonly repo: string;
  readonly action: string;
  readonly kind: ActionKind;
  readonly issue: number;
  readonly result: 'done' | 'skipped' | 'failed';
  readonly why?: string | undefined;
  readonly updatedAt?: string | undefined;
  readonly at: string;
}

interface IssueComment {
  readonly author: { readonly login: string } | null;
  readonly body: string | null;
  readonly createdAt?: string | undefined;
  readonly url?: string | undefined;
}

interface NormalizedIssue {
  readonly number: number;
  readonly key?: string | undefined;
  readonly title: string | null;
  readonly body: string | null;
  readonly state: string;
  readonly stateReason?: string | null | undefined;
  readonly url?: string | undefined;
  readonly createdAt?: string | undefined;
  readonly updatedAt: string;
  readonly closedAt?: string | null | undefined;
  readonly author: { readonly login: string } | null;
  readonly labels: { readonly nodes: readonly { readonly name: string }[] };
  readonly milestone: { readonly title: string; readonly number?: number | undefined } | null;
  readonly assignees: { readonly nodes: readonly { readonly login: string }[] };
  readonly comments: { readonly totalCount: number; readonly nodes: readonly IssueComment[] };
  readonly closedByPullRequestsReferences?: { readonly nodes: readonly Record<string, unknown>[] } | undefined;
  readonly [key: string]: unknown;
}

interface InventoryFailure {
  readonly at: string;
  readonly error: string;
}

interface InventoryResult {
  readonly repo: string;
  readonly tracker: TrackerKind;
  readonly state: IssueStateFilter;
  readonly fetchedAt: string;
  readonly viewerPermission: string | null;
  readonly complete: boolean;
  readonly issues: NormalizedIssue[];
  readonly failures: InventoryFailure[];
}

interface PreviewAction {
  readonly id: string;
  readonly issue: number;
  readonly status: 'would run' | 'not approved' | 'done before';
  readonly tracker: TrackerKind;
  readonly command?: string | undefined;
  readonly stdin?: string | undefined;
  readonly note?: { readonly command: string; readonly stdin?: string | undefined } | undefined;
  readonly lookup?: string | undefined;
  readonly manual?: boolean | undefined;
  readonly unsupported?: string | undefined;
}

interface ApplyResult {
  readonly done: string[];
  readonly skipped: { readonly id: string; readonly why?: string | undefined }[];
  readonly failed: { readonly id: string; readonly why?: string | undefined }[];
  readonly notApproved: string[];
  readonly remaining: string[];
  readonly stopped: string | null;
}

interface IssueView {
  readonly state: string;
  readonly stateReason: string | null;
  readonly title: string;
  readonly body: string;
  readonly updatedAt: string;
  readonly labels: readonly { readonly name: string }[];
  readonly milestone: string | null;
  readonly comments: readonly { readonly author: string | null; readonly body: string; readonly at: string }[];
  readonly blockedBy?: readonly string[] | undefined;
  /** The Azure revision this view shows. */
  readonly rev?: number | undefined;
}

class RateLimited extends Error {}

const BASE = '.cedarloom/backlog';
const APPLIES = 'plan-and-apply';
const ID = /^[\w.-]+$/;
const SAFE_SEGMENT = /^(?!\.{1,2}$)[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const REPO_2 = /^[A-Za-z0-9_][A-Za-z0-9._-]*\/(?!\.{1,2}$)[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const REPO_MULTI = /^[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.{1,2}(?:\/|$))[A-Za-z0-9_][A-Za-z0-9._-]*)+$/;
const JIRA_PROJECT = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const JIRA_KEY = /^([A-Za-z][A-Za-z0-9_]{0,31})-([1-9]\d{0,9})$/;
const REF = /^([A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.{1,2}(?:\/|#))[A-Za-z0-9_][A-Za-z0-9._-]*)+)#([1-9]\d*)$/;
const PASTED_TARGET = /^(?!\.{1,2}$)[A-Za-z0-9_][A-Za-z0-9._/-]*$/;
const LOGIN = /^(?!-)(?!.*\.\.)[A-Za-z0-9._-]+$/;
const WRITERS = ['TRIAGE', 'WRITE', 'MAINTAIN', 'ADMIN'];
const STATE_REASON: Record<CloseReason, string> = {
  completed: 'COMPLETED',
  'not planned': 'NOT_PLANNED',
  duplicate: 'DUPLICATE',
};
const RATE_LIMIT = /\b(?:api )?rate limit\b|\bsecondary rate limit\b|\btoo many requests\b|\bHTTP 429\b|\b429 Too Many Requests\b/i;
const CONTROL_CHARS = /[\p{Cc}\p{Cf}]/u;

const INVENTORY_PAGE = 50;
const INVENTORY_FIELDS = `number title body state stateReason url createdAt updatedAt closedAt author { login }
  labels(first: 100) { nodes { name } } milestone { title number } assignees(first: 20) { nodes { login } }
  comments(first: 100) { totalCount nodes { author { login } body createdAt url } }
  closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { number url state mergedAt } }`;
// One line: a gh that is a batch file takes no line break in an argument.
const INVENTORY_QUERY = `query($owner: String!, $name: String!, $first: Int!, $after: String, $states: [IssueState!]) {
  repository(owner: $owner, name: $name) { viewerPermission issues(first: $first, after: $after, states: $states, orderBy: { field: CREATED_AT, direction: ASC }) {
    pageInfo { hasNextPage endCursor } nodes { ${INVENTORY_FIELDS} } } } }`.replace(/\s+/g, ' ');

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const same = (x: string, y: string): boolean => x.toLowerCase() === y.toLowerCase();
const trimmed = (s: string): string => s.replace(/\r\n/g, '\n').trimEnd();
const firstLine = (e: unknown): string => {
  const x = e as { stderr?: unknown; message?: unknown };
  return String(x.stderr || x.message || e).trim().split('\n')[0] ?? '';
};

function deferLabelOf(a: Action): string {
  return a.label ?? DEFAULT_DEFER_LABEL;
}

// Validate and infer tracker from target string when --tracker is not given.
function inferTracker(target: string, hint?: TrackerKind): TrackerKind {
  if (hint !== undefined) {
    if (!(TRACKERS as readonly string[]).includes(hint)) {
      throw new BadInput(`unknown tracker ${shown(hint)}: expected one of ${TRACKERS.join(', ')}`);
    }
    return hint;
  }
  if (JIRA_PROJECT.test(target) && !target.includes('/')) return 'acli';
  if (target.split('/').length > 2 && REPO_MULTI.test(target)) return 'glab';
  return 'gh';
}

function validateTarget(raw: string, tracker: TrackerKind): string {
  const target = raw.trim();
  if (!target || target.startsWith('-') || CONTROL_CHARS.test(target)) {
    throw new BadInput(`invalid target: ${shown(target || '(empty)')}`);
  }
  if (tracker === 'pasted') {
    if (!PASTED_TARGET.test(target) || target.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) {
      throw new BadInput(`invalid pasted target name: ${shown(target)}`);
    }
    return target;
  }
  if (tracker === 'acli') {
    if (!JIRA_PROJECT.test(target)) {
      throw new BadInput(`Jira target must be a project key (for example PROJ), got ${shown(target)}`);
    }
    return target;
  }
  if (tracker === 'glab') {
    if (!REPO_MULTI.test(target)) {
      throw new BadInput(`GitLab target must be group/project (or group/subgroup/project), got ${shown(target)}`);
    }
    return target;
  }
  if (tracker === 'az') {
    const devAzure = /^https:\/\/dev\.azure\.com\/([^/]+)\/([^/]+)\/?$/.exec(target);
    if (devAzure?.[1] && devAzure[2] && SAFE_SEGMENT.test(devAzure[1]) && SAFE_SEGMENT.test(devAzure[2])) {
      return `${devAzure[1]}/${devAzure[2]}`;
    }
    if (!REPO_2.test(target)) {
      throw new BadInput(`Azure DevOps target must be <org>/<project>, got ${shown(target)}`);
    }
    return target;
  }
  if (!REPO_2.test(target)) {
    throw new BadInput(`${tracker} target must be owner/name, got ${shown(target)}`);
  }
  return target;
}

// Run a tracker CLI from an absolute PATH entry.
function realRunner(program: string, args: readonly string[], input?: string): string {
  const bin = executable(program);
  if (!bin) throw new Error(`${program} is not on PATH`);
  if (program === 'az' && (input !== undefined || args.some((arg) => /[\r\n]/.test(arg)))) {
    // az reads a request body from a file only. On Windows it is a batch file, which takes no line break in an argument: az
    // loads such a value from `@<file>` (https://learn.microsoft.com/cli/azure/use-azure-cli-successfully-tips).
    const dir = mkdtempSync(join(tmpdir(), 'backlog-'));
    const file = (name: string, text: string): string => {
      writeFileSync(join(dir, name), text);
      return join(dir, name);
    };
    try {
      return realRunner(program, args.map((arg, i) => {
        if (input !== undefined && arg === '-') return file('body.json', input);
        return /[\r\n]/.test(arg) ? `@${file(`${i}.txt`, arg)}` : arg;
      }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const r = crossSpawn().spawnSync(bin, [...args], {
    encoding: 'utf8',
    ...(input !== undefined ? { input } : {}),
    maxBuffer: 1 << 28,
    timeout: 60_000,
    killSignal: 'SIGKILL',
    windowsHide: true,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
  if (r.error || r.status !== 0) {
    throw Object.assign(r.error ?? new Error(`${program} failed (${r.status === null ? r.signal : `exit ${r.status}`})`), { stderr: r.stderr });
  }
  return r.stdout;
}

function callTool(run: ToolRunner, program: string, args: readonly string[], input?: string): string {
  try {
    return run(program, args, input);
  } catch (e) {
    if (RATE_LIMIT.test(firstLine(e))) throw new RateLimited(`rate limit, stopped without a retry: ${firstLine(e)}`);
    throw e;
  }
}

function normalizeAuthor(raw: unknown): { readonly login: string } | null {
  if (!isObject(raw)) {
    return typeof raw === 'string' && raw.trim() !== '' ? { login: raw.trim() } : null;
  }
  const login = raw['login'] ?? raw['username'] ?? raw['name'] ?? raw['displayName'] ?? raw['uniqueName'] ?? raw['accountId'];
  return typeof login === 'string' && login.trim() !== '' ? { login: login.trim() } : null;
}

function extractAdfText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (!isObject(node)) return '';
  if (typeof node['text'] === 'string') return node['text'];
  if (Array.isArray(node['content'])) {
    return node['content'].map(extractAdfText).filter(Boolean).join('\n');
  }
  return '';
}

function normalizeComments(raw: unknown): { readonly totalCount: number; readonly nodes: readonly IssueComment[] } {
  const list = isObject(raw) && Array.isArray(raw['nodes'])
    ? raw['nodes']
    : isObject(raw) && Array.isArray(raw['comments'])
      ? raw['comments']
      : Array.isArray(raw)
        ? raw
        : [];
  const nodes: IssueComment[] = [];
  for (const entry of list) {
    if (!isObject(entry)) continue;
    const rawBody = entry['body'] ?? entry['text'];
    const body = typeof rawBody === 'string'
      ? rawBody
      : rawBody === null
        ? null
        : isObject(rawBody)
          ? extractAdfText(rawBody)
          : '';
    const author = normalizeAuthor(entry['author'] ?? entry['user'] ?? entry['createdBy']);
    const createdAt = typeof entry['createdAt'] === 'string'
      ? entry['createdAt']
      : typeof entry['created_at'] === 'string'
        ? entry['created_at']
        : typeof entry['createdDate'] === 'string'
          ? entry['createdDate']
          : typeof entry['created'] === 'string'
            ? entry['created']
            : undefined;
    const url = typeof entry['url'] === 'string' ? entry['url'] : typeof entry['html_url'] === 'string' ? entry['html_url'] : undefined;
    nodes.push({
      author,
      body,
      ...(createdAt !== undefined ? { createdAt } : {}),
      ...(url !== undefined ? { url } : {}),
    });
  }
  const totalCount = isObject(raw) && typeof raw['totalCount'] === 'number'
    ? raw['totalCount']
    : isObject(raw) && typeof raw['total'] === 'number'
      ? raw['total']
      : nodes.length;
  return { totalCount, nodes };
}

function normalizeState(raw: unknown): 'OPEN' | 'CLOSED' {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (['closed', 'done', 'resolved', 'completed', 'removed', 'cancelled', 'canceled'].includes(s)) return 'CLOSED';
  return 'OPEN';
}

function extractNumber(raw: Record<string, unknown>, fallbackIndex?: number): { number: number; key?: string } {
  // A Jira record also holds an internal `id`: its key names the issue.
  if (typeof raw['key'] === 'string') {
    const m = JIRA_KEY.exec(raw['key']);
    if (m?.[2]) return { number: Number(m[2]), key: raw['key'] };
  }
  for (const field of ['number', 'iid', 'index', 'id']) {
    const val = raw[field];
    if (typeof val === 'number' && Number.isSafeInteger(val) && val >= 1) {
      const key = typeof raw['key'] === 'string' ? raw['key'] : undefined;
      return key !== undefined ? { number: val, key } : { number: val };
    }
    if (typeof val === 'string' && /^[1-9]\d*$/.test(val)) {
      const parsedNum = Number(val);
      if (Number.isSafeInteger(parsedNum) && parsedNum >= 1) {
        const key = typeof raw['key'] === 'string' ? raw['key'] : undefined;
        return key !== undefined ? { number: parsedNum, key } : { number: parsedNum };
      }
      throw new BadInput(`issue id ${shown(val)} exceeds safe integer range`);
    }
  }
  if (fallbackIndex !== undefined && fallbackIndex >= 1) return { number: fallbackIndex };
  throw new BadInput('issue record lacks a positive integer number, iid, id or KEY-n key');
}

// Normalize a raw tracker or pasted issue object into the ledger's canonical issue shape.
function normalizeIssue(raw: Record<string, unknown>, fallbackIndex?: number): NormalizedIssue {
  const fields = isObject(raw['fields']) ? raw['fields'] : null;
  const { number, key } = extractNumber(raw, fallbackIndex);
  const titleVal = raw['title'] ?? fields?.['System.Title'] ?? fields?.['summary'];
  const title = typeof titleVal === 'string' ? titleVal : titleVal === null ? null : '';
  const bodyVal = raw['body'] ?? raw['description'] ?? fields?.['System.Description'] ?? fields?.['description'];
  const body = typeof bodyVal === 'string' ? bodyVal : bodyVal === null ? null : '';
  const rawState = raw['state'] ?? fields?.['System.State'] ?? (isObject(fields?.['status']) ? fields['status']['name'] : fields?.['status']);
  const state = normalizeState(rawState);
  const stateReason = typeof raw['stateReason'] === 'string' ? raw['stateReason'] : raw['stateReason'] === null ? null : undefined;
  const updatedVal = raw['updatedAt'] ?? raw['updated_at'] ?? raw['updated'] ?? fields?.['System.ChangedDate'] ?? fields?.['updated'];
  const updatedAt = typeof updatedVal === 'string' && updatedVal.trim() !== '' ? updatedVal : new Date(0).toISOString();
  const createdVal = raw['createdAt'] ?? raw['created_at'] ?? raw['created'] ?? fields?.['System.CreatedDate'] ?? fields?.['created'];
  const createdAt = typeof createdVal === 'string' && createdVal.trim() !== '' ? createdVal : undefined;
  const closedVal = raw['closedAt'] ?? raw['closed_at'] ?? fields?.['Microsoft.VSTS.Common.ClosedDate'];
  const closedAt = typeof closedVal === 'string' ? closedVal : closedVal === null ? null : undefined;
  const urlVal = raw['url'] ?? raw['html_url'] ?? raw['web_url'];
  const url = typeof urlVal === 'string' ? urlVal : undefined;
  const author = normalizeAuthor(raw['author'] ?? raw['user'] ?? fields?.['System.CreatedBy'] ?? fields?.['reporter']);
  const labels = normalizeLabels(raw['labels'] ?? fields?.['System.Tags'] ?? fields?.['labels']);
  const rawMilestone = raw['milestone'] ?? fields?.['System.IterationPath'];
  const milestone = isObject(rawMilestone) && typeof rawMilestone['title'] === 'string'
    ? {
        title: rawMilestone['title'],
        ...(typeof rawMilestone['number'] === 'number' ? { number: rawMilestone['number'] } : {}),
      }
    : typeof rawMilestone === 'string' && rawMilestone.trim() !== ''
      ? { title: rawMilestone.trim() }
      : null;
  const rawAssignees = raw['assignees'];
  const assigneeList = isObject(rawAssignees) && Array.isArray(rawAssignees['nodes'])
    ? rawAssignees['nodes']
    : Array.isArray(rawAssignees)
      ? rawAssignees
      : [];
  const assignees = {
    nodes: assigneeList
      .map((a) => normalizeAuthor(a))
      .filter((x): x is { readonly login: string } => x !== null),
  };
  const comments = normalizeComments(raw['comments'] ?? fields?.['comment']);
  const closedBy = isObject(raw['closedByPullRequestsReferences']) && Array.isArray(raw['closedByPullRequestsReferences']['nodes'])
    ? { nodes: raw['closedByPullRequestsReferences']['nodes'].filter(isObject) }
    : undefined;

  return {
    number,
    ...(key !== undefined ? { key } : {}),
    title,
    body,
    state,
    ...(stateReason !== undefined ? { stateReason } : {}),
    ...(url !== undefined ? { url } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
    updatedAt,
    ...(closedAt !== undefined ? { closedAt } : {}),
    author,
    labels,
    milestone,
    assignees,
    comments,
    ...(closedBy !== undefined ? { closedByPullRequestsReferences: closedBy } : {}),
  };
}

// Parse a pasted JSON array, inventory object, or JSONL issue export into a normalized inventory.
export function importExport(
  repo: string,
  state: IssueStateFilter,
  rawText: string,
  now: () => Date = () => new Date(),
): InventoryResult {
  const cleanRepo = validateTarget(repo, 'pasted');
  const trimmedText = rawText.trim();
  if (!trimmedText) throw new BadInput('pasted export is empty');

  let rawItems: unknown[] = [];
  let viewerPermission: string | null = null;
  let complete = true;
  const failures: InventoryFailure[] = [];
  try {
    const parsed: unknown = JSON.parse(trimmedText);
    if (Array.isArray(parsed)) {
      rawItems = parsed;
    } else if (isObject(parsed) && Array.isArray(parsed['issues'])) {
      rawItems = parsed['issues'];
      if (typeof parsed['viewerPermission'] === 'string') viewerPermission = parsed['viewerPermission'];
      if (typeof parsed['complete'] === 'boolean') complete = parsed['complete'];
      if (Array.isArray(parsed['failures'])) {
        for (const f of parsed['failures']) {
          if (isObject(f) && typeof f['at'] === 'string' && typeof f['error'] === 'string') {
            failures.push({ at: f['at'], error: f['error'] });
          } else if (typeof f === 'string') {
            failures.push({ at: 'import', error: f });
          }
        }
      }
    } else if (isObject(parsed) && Array.isArray(parsed['nodes'])) {
      rawItems = parsed['nodes'];
    } else if (isObject(parsed) && Array.isArray(parsed['workItems'])) {
      rawItems = parsed['workItems'];
    } else if (isObject(parsed)) {
      rawItems = [parsed];
    } else {
      throw new BadInput('pasted export must be a JSON array, JSON object with issues, or JSONL');
    }
  } catch (e) {
    if (e instanceof BadInput) throw e;
    // Try JSONL (one JSON object per non-empty line).
    const lines = trimmedText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const items: unknown[] = [];
    for (const [i, line] of lines.entries()) {
      try {
        const parsedLine: unknown = JSON.parse(line);
        if (!isObject(parsedLine)) throw new BadInput(`pasted export line ${i + 1}: expected a JSON object`);
        items.push(parsedLine);
      } catch (lineErr) {
        if (lineErr instanceof BadInput) throw lineErr;
        throw new BadInput(`pasted export: invalid JSON at line ${i + 1}: ${firstLine(lineErr)}`);
      }
    }
    rawItems = items;
  }

  const issues: NormalizedIssue[] = [];
  for (const [i, item] of rawItems.entries()) {
    if (!isObject(item)) throw new BadInput(`pasted export item ${i + 1}: expected an object`);
    const normalized = normalizeIssue(item);
    if (state === 'open' && normalized.state !== 'OPEN') continue;
    if (state === 'closed' && normalized.state !== 'CLOSED') continue;
    issues.push(normalized);
  }

  return {
    repo: cleanRepo,
    tracker: 'pasted',
    state,
    fetchedAt: now().toISOString(),
    viewerPermission,
    complete,
    issues,
    failures,
  };
}

function fetchGitHub(repo: string, state: IssueStateFilter, run: ToolRunner, now: () => Date): InventoryResult {
  const [owner = '', name = ''] = repo.split('/');
  const states = state === 'all' ? ['OPEN', 'CLOSED'] : [state.toUpperCase()];
  const issues: NormalizedIssue[] = [];
  const failures: InventoryFailure[] = [];
  let viewerPermission: string | null = null;
  let complete = false;
  let graphqlError = false;
  let after: string | null = null;

  for (let page = 1; ; page++) {
    const at = `page ${page}`;
    const args = [
      'api', 'graphql',
      '-f', `query=${INVENTORY_QUERY}`,
      '-f', `owner=${owner}`,
      '-f', `name=${name}`,
      '-F', `first=${INVENTORY_PAGE}`,
      ...states.flatMap((s) => ['-f', `states[]=${s}`]),
      ...(after !== null ? ['-f', `after=${after}`] : []),
    ];
    let out: string;
    try {
      out = callTool(run, 'gh', args);
    } catch (e) {
      failures.push({ at, error: firstLine(e) });
      break;
    }
    let doc: unknown;
    try {
      doc = JSON.parse(out);
    } catch (e) {
      failures.push({ at, error: `invalid JSON: ${firstLine(e)}` });
      break;
    }
    if (!isObject(doc)) {
      failures.push({ at, error: 'response is not a JSON object' });
      break;
    }
    if (Array.isArray(doc['errors']) && doc['errors'].length > 0) {
      graphqlError = true;
      for (const err of doc['errors']) {
        failures.push({ at, error: isObject(err) && typeof err['message'] === 'string' ? err['message'] : String(err) });
      }
    }
    const repository = isObject(doc['data']) && isObject(doc['data']['repository']) ? doc['data']['repository'] : null;
    if (typeof repository?.['viewerPermission'] === 'string') viewerPermission = repository['viewerPermission'];
    const data = repository ? repository['issues'] : null;
    if (!isObject(data) || !Array.isArray(data['nodes']) || !isObject(data['pageInfo'])) {
      failures.push({ at, error: 'no issues in the response' });
      break;
    }
    for (const node of data['nodes']) {
      if (!isObject(node)) continue;
      issues.push(normalizeIssue(node));
      const comments = node['comments'];
      if (isObject(comments) && Array.isArray(comments['nodes']) && Number(comments['totalCount']) > comments['nodes'].length) {
        failures.push({ at: `issue ${String(node['number'])}`, error: `${comments['nodes'].length} of ${String(comments['totalCount'])} comments fetched` });
      }
    }
    const info = data['pageInfo'];
    if (info['hasNextPage'] !== true) {
      complete = !graphqlError;
      break;
    }
    if (typeof info['endCursor'] !== 'string' || info['endCursor'] === after) {
      failures.push({ at, error: 'a next page without a new cursor' });
      break;
    }
    after = info['endCursor'];
  }

  return { repo, tracker: 'gh', state, fetchedAt: now().toISOString(), viewerPermission, complete, issues, failures };
}

function fetchGitLab(repo: string, state: IssueStateFilter, run: ToolRunner, now: () => Date): InventoryResult {
  const glState = state === 'open' ? 'opened' : state;
  const encoded = encodeURIComponent(repo);
  const issues: NormalizedIssue[] = [];
  const failures: InventoryFailure[] = [];
  let complete = false;

  for (let page = 1; ; page++) {
    const at = `page ${page}`;
    let out: string;
    try {
      out = callTool(run, 'glab', ['api', `projects/${encoded}/issues?state=${glState}&per_page=100&page=${page}`]);
    } catch (e) {
      failures.push({ at, error: firstLine(e) });
      break;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(out);
    } catch (e) {
      failures.push({ at, error: `invalid JSON: ${firstLine(e)}` });
      break;
    }
    if (!Array.isArray(parsed)) {
      failures.push({ at, error: 'expected a JSON array of issues' });
      break;
    }
    for (const item of parsed) {
      if (isObject(item)) issues.push(normalizeIssue(item));
    }
    if (parsed.length < 100) {
      complete = true;
      break;
    }
  }

  return { repo, tracker: 'glab', state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
}

function fetchGitea(repo: string, state: IssueStateFilter, run: ToolRunner, now: () => Date): InventoryResult {
  const issues: NormalizedIssue[] = [];
  const failures: InventoryFailure[] = [];
  let complete = false;

  for (let page = 1; ; page++) {
    const at = `page ${page}`;
    let out: string;
    try {
      out = callTool(run, 'tea', ['issues', 'list', '--repo', repo, '--state', state, '--limit', '100', '--page', String(page), '--output', 'json']);
    } catch (e) {
      failures.push({ at, error: firstLine(e) });
      break;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(out);
    } catch (e) {
      failures.push({ at, error: `invalid JSON: ${firstLine(e)}` });
      break;
    }
    if (!Array.isArray(parsed)) {
      failures.push({ at, error: 'expected a JSON array of issues' });
      break;
    }
    for (const item of parsed) {
      if (isObject(item)) issues.push(normalizeIssue(item));
    }
    if (parsed.length < 100) {
      complete = true;
      break;
    }
  }

  return { repo, tracker: 'tea', state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
}

function fetchForgejo(repo: string, state: IssueStateFilter, run: ToolRunner, now: () => Date): InventoryResult {
  const issues: NormalizedIssue[] = [];
  const failures: InventoryFailure[] = [];
  let complete = false;
  let out: string;
  try {
    out = callTool(run, 'fj', ['issue', 'list', '--repo', repo, '--state', state, '--json']);
  } catch (e) {
    failures.push({ at: 'page 1', error: firstLine(e) });
    return { repo, tracker: 'fj', state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
  }
  try {
    const parsed: unknown = JSON.parse(out);
    const list = Array.isArray(parsed) ? parsed : isObject(parsed) && Array.isArray(parsed['issues']) ? parsed['issues'] : null;
    if (!list) {
      failures.push({ at: 'page 1', error: 'expected a JSON array of issues' });
    } else {
      for (const item of list) {
        if (isObject(item)) issues.push(normalizeIssue(item));
      }
      complete = true;
    }
  } catch (e) {
    failures.push({ at: 'page 1', error: `invalid JSON: ${firstLine(e)}` });
  }
  return { repo, tracker: 'fj', state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
}

function fetchAzure(repo: string, state: IssueStateFilter, run: ToolRunner, now: () => Date): InventoryResult {
  const [org = '', project = ''] = repo.split('/');
  const orgUrl = `https://dev.azure.com/${org}`;
  const stateClause = state === 'open'
    ? "AND [System.State] NOT IN ('Closed', 'Done', 'Removed')"
    : state === 'closed'
      ? "AND [System.State] IN ('Closed', 'Done')"
      : '';
  const wiql = `SELECT [System.Id], [System.Title], [System.State], [System.ChangedDate], [System.Tags], [System.IterationPath], [System.Description] FROM WorkItems WHERE [System.TeamProject] = '${project.replaceAll("'", "''")}' ${stateClause} ORDER BY [System.Id] ASC`.trim();
  const issues: NormalizedIssue[] = [];
  const failures: InventoryFailure[] = [];
  let complete = false;
  let out: string;
  try {
    out = callTool(run, 'az', ['boards', 'query', '--wiql', wiql, '--org', orgUrl, '--project', project, '--output', 'json']);
  } catch (e) {
    failures.push({ at: 'query', error: firstLine(e) });
    return { repo, tracker: 'az', state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
  }
  try {
    const parsed: unknown = JSON.parse(out);
    if (!Array.isArray(parsed)) {
      failures.push({ at: 'query', error: 'expected a JSON array of work items' });
    } else {
      for (const item of parsed) {
        if (isObject(item)) issues.push(normalizeIssue(item));
      }
      complete = true;
    }
  } catch (e) {
    failures.push({ at: 'query', error: `invalid JSON: ${firstLine(e)}` });
  }
  return { repo, tracker: 'az', state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
}

function fetchJira(project: string, state: IssueStateFilter, run: ToolRunner, now: () => Date): InventoryResult {
  const statusClause = state === 'open'
    ? ' AND statusCategory != Done'
    : state === 'closed'
      ? ' AND statusCategory = Done'
      : '';
  const jql = `project = "${project}"${statusClause} ORDER BY key ASC`;
  const issues: NormalizedIssue[] = [];
  const failures: InventoryFailure[] = [];
  let complete = false;
  let out: string;
  try {
    out = callTool(run, 'acli', ['jira', 'workitem', 'search', '--jql', jql, '--json']);
  } catch (e) {
    failures.push({ at: 'search', error: firstLine(e) });
    return { repo: project, tracker: 'acli', state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
  }
  try {
    const parsed: unknown = JSON.parse(out);
    const list = Array.isArray(parsed) ? parsed : isObject(parsed) && Array.isArray(parsed['issues']) ? parsed['issues'] : null;
    if (!list) {
      failures.push({ at: 'search', error: 'expected a JSON array of Jira issues' });
    } else {
      for (const item of list) {
        if (isObject(item)) issues.push(normalizeIssue(item));
      }
      complete = true;
    }
  } catch (e) {
    failures.push({ at: 'search', error: `invalid JSON: ${firstLine(e)}` });
  }
  return { repo: project, tracker: 'acli', state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
}

// Fetch every issue of the target in scope through the selected standalone tracker CLI.
export function fetchIssues(
  repo: string,
  state: IssueStateFilter,
  run: ToolRunner,
  now: () => Date = () => new Date(),
  options: { readonly tracker?: TrackerKind | undefined } = {},
): InventoryResult {
  const tracker = inferTracker(repo, options.tracker);
  const target = validateTarget(repo, tracker);
  switch (tracker) {
    case 'gh': return fetchGitHub(target, state, run, now);
    case 'glab': return fetchGitLab(target, state, run, now);
    case 'tea': return fetchGitea(target, state, run, now);
    case 'fj': return fetchForgejo(target, state, run, now);
    case 'az': return fetchAzure(target, state, run, now);
    case 'acli': return fetchJira(target, state, run, now);
    case 'pasted': throw new BadInput('pasted tracker requires --from <file> (or - for stdin)');
  }
}

// Filter issues to keep text only from authors with write access (--trusted-only).
export function trustedOnly<T extends Record<string, unknown>>(issues: readonly T[], writes: (login: string) => boolean): T[] {
  const trusted = (node: unknown): boolean => {
    const login = isObject(node) && isObject(node['author']) ? node['author']['login'] : null;
    return typeof login === 'string' && writes(login);
  };
  return issues.map((issue) => {
    const comments = isObject(issue['comments']) && Array.isArray(issue['comments']['nodes']) ? issue['comments'] : { nodes: [] };
    const nodes = trusted(issue)
      ? (comments['nodes'] as unknown[]).map((c) => (trusted(c) ? c : { ...(isObject(c) ? c : {}), body: null }))
      : [];
    return {
      ...issue,
      ...(trusted(issue) ? {} : { title: null, body: null }),
      comments: { ...comments, nodes },
    };
  });
}

function blockerOf(repo: string, blocker: unknown, tracker: TrackerKind): { readonly repo: string; readonly number: number; readonly key?: string | undefined } | null {
  if (typeof blocker === 'number' && Number.isSafeInteger(blocker)) {
    return blocker >= 1
      ? { repo, number: blocker, ...(tracker === 'acli' ? { key: `${repo}-${blocker}` } : {}) }
      : null;
  }
  if (typeof blocker !== 'string') return null;
  if (tracker === 'acli') {
    const jm = JIRA_KEY.exec(blocker);
    if (jm?.[1] && jm[2]) return { repo: jm[1], number: Number(jm[2]), key: `${jm[1]}-${jm[2]}` };
  }
  const m = REF.exec(blocker);
  return m?.[1] && m[2] && Number.isSafeInteger(Number(m[2])) ? { repo: m[1], number: Number(m[2]) } : null;
}

function refOf(plan: Plan, a: Action, tracker: TrackerKind): string {
  const b = blockerOf(plan.repo, a.blocker, tracker);
  if (!b) throw new BadInput(`action ${a.id}: no blocker`);
  return b.key ?? `${b.repo}#${b.number}`;
}

// Validate a plan object as written by the skill (ledger.md).
export function parsePlan(value: unknown, trackerOverride?: TrackerKind, prefix?: string): Plan {
  if (!isObject(value) || typeof value['id'] !== 'string' || !ID.test(value['id'])) {
    throw new BadInput('the plan needs an id of letters, digits, dot, dash or underscore');
  }
  if (typeof value['repo'] !== 'string') throw new BadInput('the plan needs repo');
  const rawTracker = value['tracker'];
  if (rawTracker !== undefined && (typeof rawTracker !== 'string' || !(TRACKERS as readonly string[]).includes(rawTracker))) {
    throw new BadInput(`the plan tracker must be one of ${TRACKERS.join(', ')}`);
  }
  const tracker = inferTracker(value['repo'], trackerOverride ?? (rawTracker as TrackerKind | undefined));
  const repo = validateTarget(value['repo'], tracker);
  if (!Array.isArray(value['actions'])) throw new BadInput('the plan needs an actions list');

  const ids = new Set<string>();
  const actions = value['actions'].map((a: unknown): Action => {
    const where = isObject(a) && typeof a['id'] === 'string' ? `action ${a['id']}` : 'an action';
    const bad = (why: string) => new BadInput(`${where}: ${why}`);
    if (!isObject(a) || typeof a['id'] !== 'string' || !ID.test(a['id'])) throw bad('needs an id of letters, digits, dot, dash or underscore');
    if (ids.has(a['id'])) throw bad('the id is used twice');
    ids.add(a['id']);
    const issue = a['issue'];
    if (typeof issue !== 'number' || !Number.isSafeInteger(issue) || issue < 1) throw bad('needs the issue number');
    if (typeof a['kind'] !== 'string' || !(KINDS as readonly string[]).includes(a['kind'])) throw bad(`kind must be one of ${KINDS.join(', ')}`);
    if (typeof a['updatedAt'] !== 'string' || Number.isNaN(Date.parse(a['updatedAt']))) throw bad('needs the updatedAt the issue had when planned');
    if (a['approved'] !== undefined && typeof a['approved'] !== 'boolean') throw bad('approved must be true or false');
    const text = (key: string) => a[key] === undefined || (typeof a[key] === 'string' && a[key] !== '');
    const names = (key: string) => a[key] === undefined || (Array.isArray(a[key]) && a[key].every((n: unknown) => typeof n === 'string' && n !== '' && !n.includes(',')));
    if (!['body', 'title', 'note'].every(text) || !['add', 'remove'].every(names)) {
      throw bad('body, title and note must be text, add and remove lists of label names without commas');
    }
    if (a['label'] !== undefined && (typeof a['label'] !== 'string' || a['label'] === '' || a['label'].includes(','))) {
      throw bad('label must be a non-empty label name without commas');
    }
    const kind = a['kind'] as ActionKind;
    // apply starts the tracker CLI itself, out of sight of a guard on the session's commands.
    const labels = [a['add'], a['remove'], a['label']].flat().filter((name): name is string => typeof name === 'string');
    if (labels.some((name) => namesRiskLabel(name, prefix))) throw bad('a plan carries no risk label: run the commands risk-label prints');
    if (a['label'] !== undefined && kind !== 'defer') throw bad('only defer carries label');
    if (a['note'] !== undefined && kind !== 'close' && kind !== 'reopen') throw bad('only a close or reopen carries a note');
    if (kind === 'reopen' && a['note'] === undefined) throw bad('a reopen needs note, its justification');
    if (kind === 'comment' && a['body'] === undefined) throw bad('a comment needs body');
    if (kind === 'edit' && a['body'] === undefined && a['title'] === undefined) throw bad('an edit needs title or body');
    if (kind === 'labels' && !((a['add'] as string[] | undefined)?.length || (a['remove'] as string[] | undefined)?.length)) throw bad('labels needs add or remove');
    if (kind === 'milestone' && !(a['milestone'] === null || (typeof a['milestone'] === 'string' && a['milestone'] !== ''))) throw bad('milestone needs a title or null');
    if (kind === 'close' && (typeof a['reason'] !== 'string' || !(REASONS as readonly string[]).includes(a['reason']))) {
      throw bad(`a close needs reason ${REASONS.join(', ')}`);
    }
    if (kind === 'close' && a['reason'] === 'duplicate' && (typeof a['duplicateOf'] !== 'number' || !Number.isSafeInteger(a['duplicateOf']) || a['duplicateOf'] === issue || a['duplicateOf'] < 1)) {
      throw bad('a duplicate close needs duplicateOf, another issue number');
    }
    const blocker = kind === 'blocked-by' ? blockerOf(repo, a['blocker'], tracker) : null;
    if (kind === 'blocked-by' && (!blocker || (same(blocker.repo, repo) && blocker.number === issue))) {
      throw bad('blocked-by needs blocker, another issue number or owner/repo#n');
    }
    if (a['unblock'] !== undefined && (kind !== 'blocked-by' || typeof a['unblock'] !== 'boolean')) {
      throw bad('only a blocked-by carries unblock, true or false');
    }
    return a as unknown as Action;
  });

  return {
    id: value['id'],
    repo,
    ...(rawTracker !== undefined ? { tracker: rawTracker as TrackerKind } : {}),
    actions,
  };
}

function checkLog(plan: Plan, log: readonly LogEntry[]): void {
  for (const e of log.filter((x) => x.plan === plan.id)) {
    const a = plan.actions.find((x) => x.id === e.action);
    if (e.repo !== plan.repo || (a && (a.issue !== e.issue || a.kind !== e.kind))) {
      throw new BadInput(`the log holds action ${e.action} of plan ${plan.id} for ${e.repo} #${e.issue} (${e.kind}); give a changed action a new id, or the plan a new id`);
    }
  }
}

const markerOf = (plan: Plan, a: Action): string => `<!-- backlog:${plan.id}/${a.id} -->`;
// Only trust an existing marker comment when the applying account (`me`) is verified.
const marked = (view: IssueView, plan: Plan, a: Action, me: string) =>
  me === '' ? undefined : view.comments.find((c) => c.author === me && c.body.includes(markerOf(plan, a)));
const posted = (view: IssueView, plan: Plan, a: Action, me: string): boolean => marked(view, plan, a, me) !== undefined;
const markerCount = (view: IssueView, plan: Plan, a: Action): number =>
  view.comments.filter((c) => c.body.includes(markerOf(plan, a))).length;
const markedText = (plan: Plan, a: Action, text: string): string => `${text}\n\n${markerOf(plan, a)}`;
const runOrder = (actions: readonly Action[]): Action[] => [...actions.filter((a) => a.kind !== 'close'), ...actions.filter((a) => a.kind === 'close')];

interface BuiltCliCall {
  readonly program: string;
  readonly args: readonly string[];
  readonly stdin?: string | undefined;
  readonly lookup?: { readonly program: string; readonly args: readonly string[] } | undefined;
  readonly unsupported?: string | undefined;
}

function buildCommentCall(plan: Plan, a: Action, text: string, tracker: TrackerKind): BuiltCliCall {
  const n = String(a.issue);
  const body = markedText(plan, a, text);
  switch (tracker) {
    case 'gh':
      return { program: 'gh', args: ['issue', 'comment', n, '-R', plan.repo, '--body-file', '-'], stdin: body };
    case 'glab':
      return { program: 'glab', args: ['issue', 'note', n, '--repo', plan.repo, '--message', body] };
    case 'tea':
      return { program: 'tea', args: ['comment', n, '--repo', plan.repo, '--', body] };
    case 'fj':
      return { program: 'fj', args: ['issue', 'comment', n, '--repo', plan.repo, '--body', body] };
    case 'az': {
      const [org = ''] = plan.repo.split('/');
      return { program: 'az', args: ['boards', 'work-item', 'update', '--id', n, '--org', `https://dev.azure.com/${org}`, '--discussion', body, '--output', 'json'] };
    }
    case 'acli':
      return { program: 'acli', args: ['jira', 'workitem', 'comment', 'create', '--key', `${plan.repo}-${n}`, '--body', body] };
    case 'pasted':
      return { program: 'pasted', args: [], unsupported: 'pasted mode has no tracker CLI' };
  }
}

function buildActionCall(plan: Plan, a: Action, tracker: TrackerKind, blockerIdValue: string, currentLabels?: readonly string[], rev?: number): BuiltCliCall {
  const n = String(a.issue);
  if (tracker === 'pasted') return { program: 'pasted', args: [], unsupported: 'pasted mode has no tracker CLI; apply approved actions manually' };
  if (a.kind === 'defer') return labelCall(tracker, plan.repo, n, [deferLabelOf(a)], [], currentLabels, rev);
  if (a.kind === 'labels') return labelCall(tracker, plan.repo, n, a.add ?? [], a.remove ?? [], currentLabels, rev);
  switch (tracker) {
    case 'gh': {
      switch (a.kind) {
        case 'comment':
          return buildCommentCall(plan, a, a.body ?? '', 'gh');
        case 'edit':
          return {
            program: 'gh',
            args: [
              'issue', 'edit', n, '-R', plan.repo,
              ...(a.title !== undefined ? ['--title', a.title] : []),
              ...(a.body !== undefined ? ['--body-file', '-'] : []),
            ],
            ...(a.body !== undefined ? { stdin: a.body } : {}),
          };
        case 'milestone':
          return {
            program: 'gh',
            args: a.milestone === null || a.milestone === undefined
              ? ['issue', 'edit', n, '-R', plan.repo, '--remove-milestone']
              : ['issue', 'edit', n, '-R', plan.repo, '--milestone', a.milestone],
          };
        case 'close':
          return {
            program: 'gh',
            args: a.reason === 'duplicate'
              ? ['issue', 'close', n, '-R', plan.repo, '--reason', 'duplicate', '--duplicate-of', String(a.duplicateOf)]
              : ['issue', 'close', n, '-R', plan.repo, '--reason', a.reason ?? 'completed'],
          };
        case 'reopen':
          return { program: 'gh', args: ['issue', 'reopen', n, '-R', plan.repo] };
        case 'blocked-by': {
          const b = blockerOf(plan.repo, a.blocker, 'gh')!;
          const lookup = { program: 'gh', args: ['api', `repos/${b.repo}/issues/${b.number}`, '--jq', '.id'] };
          return a.unblock === true
            ? { program: 'gh', args: ['api', '-X', 'DELETE', `repos/${plan.repo}/issues/${n}/dependencies/blocked_by/${blockerIdValue}`], lookup }
            : { program: 'gh', args: ['api', '-X', 'POST', `repos/${plan.repo}/issues/${n}/dependencies/blocked_by`, '-F', `issue_id=${blockerIdValue}`], lookup };
        }
      }
    }

    case 'glab': {
      switch (a.kind) {
        case 'comment':
          return buildCommentCall(plan, a, a.body ?? '', 'glab');
        case 'edit':
          return {
            program: 'glab',
            args: [
              'issue', 'update', n, '--repo', plan.repo,
              ...(a.title !== undefined ? ['--title', a.title] : []),
              ...(a.body !== undefined ? ['--description', a.body] : []),
            ],
          };
        case 'milestone':
          return {
            program: 'glab',
            args: a.milestone === null || a.milestone === undefined
              ? ['issue', 'update', n, '--repo', plan.repo, '--unassign-milestone']
              : ['issue', 'update', n, '--repo', plan.repo, '--milestone', a.milestone],
          };
        case 'close':
          if (a.reason === 'duplicate') {
            return { program: 'glab', args: ['issue', 'close', n, '--repo', plan.repo], unsupported: 'glab CLI has no native duplicate-close flag; link the canonical issue via /duplicate quick action or GitLab API' };
          }
          return { program: 'glab', args: ['issue', 'close', n, '--repo', plan.repo] };
        case 'reopen':
          return { program: 'glab', args: ['issue', 'reopen', n, '--repo', plan.repo] };
        case 'blocked-by': {
          const b = blockerOf(plan.repo, a.blocker, 'glab')!;
          const encoded = encodeURIComponent(plan.repo);
          if (a.unblock === true) {
            return {
              program: 'glab',
              args: ['api', '-X', 'DELETE', `projects/${encoded}/issues/${n}/links/${blockerIdValue}`],
              unsupported: 'glab unblock requires resolving the link id through the GitLab links API',
            };
          }
          return {
            program: 'glab',
            args: [
              'api', '-X', 'POST', `projects/${encoded}/issues/${n}/links`,
              '-f', `target_project_id=${b.repo}`,
              '-f', `target_issue_iid=${b.number}`,
              '-f', 'link_type=is_blocked_by',
            ],
          };
        }
      }
    }

    case 'tea': {
      switch (a.kind) {
        case 'comment':
          return buildCommentCall(plan, a, a.body ?? '', 'tea');
        case 'edit':
          return {
            program: 'tea',
            args: [
              'issues', 'edit', n, '--repo', plan.repo,
              ...(a.title !== undefined ? ['--title', a.title] : []),
              ...(a.body !== undefined ? ['--description', a.body] : []),
            ],
          };
        case 'milestone':
          if (a.milestone === null || a.milestone === undefined) {
            return { program: 'tea', args: ['issues', 'edit', n, '--repo', plan.repo], unsupported: 'tea CLI has no native flag to clear a milestone; clear it via Gitea REST API or the web UI' };
          }
          return { program: 'tea', args: ['issues', 'edit', n, '--repo', plan.repo, '--milestone', a.milestone] };
        case 'close':
          if (a.reason === 'duplicate') {
            return { program: 'tea', args: ['issues', 'close', n, '--repo', plan.repo], unsupported: 'tea CLI has no native duplicate-close flag; link the canonical issue in a comment and close as not planned or via Gitea UI' };
          }
          return { program: 'tea', args: ['issues', 'close', n, '--repo', plan.repo] };
        case 'reopen':
          return { program: 'tea', args: ['issues', 'reopen', n, '--repo', plan.repo] };
        case 'blocked-by':
          return {
            program: 'tea',
            args: ['issues', n, '--repo', plan.repo],
            unsupported: `tea CLI has no native dependency flag; update blocker ${refOf(plan, a, 'tea')} via Gitea REST API or the web UI`,
          };
      }
    }

    case 'fj': {
      switch (a.kind) {
        case 'comment':
          return buildCommentCall(plan, a, a.body ?? '', 'fj');
        case 'edit':
          return {
            program: 'fj',
            args: [
              'issue', 'edit', n, '--repo', plan.repo,
              ...(a.title !== undefined ? ['--title', a.title] : []),
              ...(a.body !== undefined ? ['--body', a.body] : []),
            ],
          };
        case 'milestone':
          if (a.milestone === null || a.milestone === undefined) {
            return { program: 'fj', args: ['issue', 'edit', n, '--repo', plan.repo], unsupported: 'fj CLI has no native flag to clear a milestone; clear it via Forgejo REST API or the web UI' };
          }
          return { program: 'fj', args: ['issue', 'edit', n, '--repo', plan.repo, '--milestone', a.milestone] };
        case 'close':
          if (a.reason === 'duplicate') {
            return { program: 'fj', args: ['issue', 'close', n, '--repo', plan.repo], unsupported: 'fj CLI has no native duplicate-close flag; link the canonical issue in a comment and close as not planned or via Forgejo UI' };
          }
          return { program: 'fj', args: ['issue', 'close', n, '--repo', plan.repo] };
        case 'reopen':
          return { program: 'fj', args: ['issue', 'reopen', n, '--repo', plan.repo] };
        case 'blocked-by':
          return {
            program: 'fj',
            args: ['issue', 'view', n, '--repo', plan.repo],
            unsupported: `fj CLI has no native dependency flag; update blocker ${refOf(plan, a, 'fj')} via Forgejo REST API or the web UI`,
          };
      }
    }

    case 'az': {
      const [org = ''] = plan.repo.split('/');
      const orgUrl = `https://dev.azure.com/${org}`;
      switch (a.kind) {
        case 'comment':
          return buildCommentCall(plan, a, a.body ?? '', 'az');
        case 'edit':
          return {
            program: 'az',
            args: [
              'boards', 'work-item', 'update', '--id', n, '--org', orgUrl,
              ...(a.title !== undefined ? ['--title', a.title] : []),
              ...(a.body !== undefined ? ['--description', a.body] : []),
              '--output', 'json',
            ],
          };
        case 'milestone':
          if (a.milestone === null || a.milestone === undefined) {
            return { program: 'az', args: ['boards', 'work-item', 'update', '--id', n, '--org', orgUrl, '--output', 'json'], unsupported: 'Azure Boards work items require an iteration path; assign a root iteration instead of null' };
          }
          return {
            program: 'az',
            args: ['boards', 'work-item', 'update', '--id', n, '--org', orgUrl, '--iteration', a.milestone, '--output', 'json'],
          };
        case 'close':
          if (a.reason === 'duplicate') {
            return { program: 'az', args: ['boards', 'work-item', 'update', '--id', n, '--org', orgUrl, '--state', 'Closed', '--output', 'json'], unsupported: 'Azure Boards duplicate close requires adding a Duplicate relation to the canonical work item; update manually or configure CedarLoom' };
          }
          return { program: 'az', args: ['boards', 'work-item', 'update', '--id', n, '--org', orgUrl, '--state', 'Closed', '--output', 'json'] };
        case 'reopen':
          return { program: 'az', args: ['boards', 'work-item', 'update', '--id', n, '--org', orgUrl, '--state', 'Active', '--output', 'json'] };
        case 'blocked-by': {
          const b = blockerOf(plan.repo, a.blocker, 'az')!;
          return {
            program: 'az',
            args: [
              'boards', 'work-item', 'relation', a.unblock === true ? 'remove' : 'add',
              '--id', n, '--relation-type', 'Predecessor', '--target-id', String(b.number),
              '--org', orgUrl, '--output', 'json',
            ],
          };
        }
      }
    }

    case 'acli': {
      const key = `${plan.repo}-${n}`;
      switch (a.kind) {
        case 'comment':
          return buildCommentCall(plan, a, a.body ?? '', 'acli');
        case 'edit':
          return {
            program: 'acli',
            args: [
              'jira', 'workitem', 'edit', '--key', key,
              ...(a.title !== undefined ? ['--summary', a.title] : []),
              ...(a.body !== undefined ? ['--description', a.body] : []),
            ],
          };
        case 'milestone':
          return {
            program: 'acli',
            args: ['jira', 'workitem', 'edit', '--key', key],
            unsupported: 'acli milestone/fixVersion changes vary by Jira project schema; update manually or configure CedarLoom',
          };
        case 'close':
          if (a.reason === 'duplicate') {
            return { program: 'acli', args: ['jira', 'workitem', 'transition', '--key', key, '--status', 'Done'], unsupported: 'acli duplicate close requires creating a Duplicate link and resolution; update manually or configure CedarLoom' };
          }
          return { program: 'acli', args: ['jira', 'workitem', 'transition', '--key', key, '--status', 'Done'] };
        case 'reopen':
          return { program: 'acli', args: ['jira', 'workitem', 'transition', '--key', key, '--status', 'To Do'] };
        case 'blocked-by': {
          const b = blockerOf(plan.repo, a.blocker, 'acli')!;
          const blockerKey = b.key ?? `${b.repo}-${b.number}`;
          if (a.unblock === true) {
            return {
              program: 'acli',
              args: ['jira', 'workitem', 'link', 'delete', '--out', blockerKey, '--in', key, '--type', 'Blocks'],
            };
          }
          return {
            program: 'acli',
            args: ['jira', 'workitem', 'link', 'create', '--out', blockerKey, '--in', key, '--type', 'Blocks'],
          };
        }
      }
    }
  }
}

// Dry run: returns each action in run order with its exact command (or manual note for pasted mode) without calling any CLI.
export function preview(plan: Plan, log: readonly LogEntry[], trackerOverride?: TrackerKind): PreviewAction[] {
  checkLog(plan, log);
  const tracker = inferTracker(plan.repo, trackerOverride ?? plan.tracker);
  return runOrder(plan.actions).map((a) => {
    const status: PreviewAction['status'] = a.approved !== true
      ? 'not approved'
      : log.some((e) => e.plan === plan.id && e.action === a.id && e.result === 'done')
        ? 'done before'
        : 'would run';
    if (tracker === 'pasted') {
      return {
        id: a.id,
        issue: a.issue,
        status,
        tracker,
        manual: true,
        unsupported: 'pasted mode has no tracker CLI; apply approved actions manually',
      };
    }
    const placeholder = a.kind === 'blocked-by' ? `<id of ${refOf(plan, a, tracker)}>` : '';
    const built = buildActionCall(plan, a, tracker, placeholder);
    const noteCall = a.note !== undefined ? buildCommentCall(plan, a, a.note, tracker) : undefined;
    return {
      id: a.id,
      issue: a.issue,
      status,
      tracker,
      ...(noteCall ? { note: { command: formatCommand(noteCall.program, noteCall.args), ...(noteCall.stdin !== undefined ? { stdin: noteCall.stdin } : {}) } } : {}),
      ...(built.lookup ? { lookup: formatCommand(built.lookup.program, built.lookup.args) } : {}),
      command: formatCommand(built.program, built.args),
      ...(built.stdin !== undefined ? { stdin: built.stdin } : {}),
      ...(built.unsupported !== undefined ? { unsupported: built.unsupported } : {}),
    };
  });
}

function shows(view: IssueView, plan: Plan, a: Action, me: string, tracker: TrackerKind, beforeMarkerCount?: number): boolean {
  const labels = view.labels.map((l) => l.name);
  switch (a.kind) {
    case 'comment':
      if (me !== '') return posted(view, plan, a, me);
      return beforeMarkerCount !== undefined && markerCount(view, plan, a) > beforeMarkerCount;
    case 'edit':
      return (a.title === undefined || view.title === a.title) && (a.body === undefined || trimmed(view.body) === trimmed(a.body));
    case 'labels':
      return (a.add ?? []).every((l) => labels.some((n) => same(n, l))) && !(a.remove ?? []).some((l) => labels.some((n) => same(n, l)));
    case 'defer':
      return labels.some((n) => same(n, deferLabelOf(a)));
    case 'milestone':
      return a.milestone === null || a.milestone === undefined ? view.milestone === null : view.milestone === a.milestone;
    case 'close':
      if (tracker === 'gh') return view.state === 'CLOSED' && view.stateReason === STATE_REASON[a.reason ?? 'completed'];
      return view.state === 'CLOSED';
    case 'reopen':
      return view.state === 'OPEN';
    case 'blocked-by':
      return (view.blockedBy ?? []).some((r) => same(r, refOf(plan, a, tracker))) !== (a.unblock === true);
  }
}

function viewIssue(plan: Plan, a: Action, tracker: TrackerKind, run: ToolRunner): IssueView {
  const n = String(a.issue);
  if (tracker === 'gh') {
    const raw = JSON.parse(callTool(run, 'gh', ['issue', 'view', n, '-R', plan.repo, '--json', 'state,stateReason,title,body,labels,milestone,updatedAt'])) as Record<string, unknown>;
    const rawComments = callTool(run, 'gh', ['api', '--paginate', `repos/${plan.repo}/issues/${n}/comments`, '--jq', '.[] | {author: .user.login, body: (.body // ""), at: .created_at}']).trim();
    const comments = rawComments
      ? rawComments.split('\n').filter(Boolean).map((line) => JSON.parse(line) as { author: string | null; body: string; at: string })
      : [];
    let blockedBy: string[] | undefined;
    if (a.kind === 'blocked-by') {
      const rawBlockers = callTool(run, 'gh', ['api', '--paginate', `repos/${plan.repo}/issues/${n}/dependencies/blocked_by`, '--jq', '.[] | {repo: (.repository_url | sub("^.*/repos/"; "")), number}']).trim();
      blockedBy = rawBlockers
        ? rawBlockers.split('\n').filter(Boolean).map((line) => {
            const b = JSON.parse(line) as { repo: string; number: number };
            return `${b.repo}#${b.number}`;
          })
        : [];
    }
    const milestone = isObject(raw['milestone']) && typeof raw['milestone']['title'] === 'string' ? raw['milestone']['title'] : null;
    return {
      state: normalizeState(raw['state']),
      stateReason: typeof raw['stateReason'] === 'string' && raw['stateReason'] !== '' ? raw['stateReason'] : null,
      title: typeof raw['title'] === 'string' ? raw['title'] : '',
      body: typeof raw['body'] === 'string' ? raw['body'] : '',
      updatedAt: typeof raw['updatedAt'] === 'string' ? raw['updatedAt'] : '',
      labels: normalizeLabels(raw['labels']).nodes,
      milestone,
      comments,
      ...(blockedBy !== undefined ? { blockedBy } : {}),
    };
  }

  let rawOut: string;
  if (tracker === 'glab') {
    rawOut = callTool(run, 'glab', ['issue', 'view', n, '--repo', plan.repo, '--comments', '--output', 'json']);
  } else if (tracker === 'tea') {
    rawOut = callTool(run, 'tea', ['issues', n, '--repo', plan.repo, '--comments', '--output', 'json']);
  } else if (tracker === 'fj') {
    rawOut = callTool(run, 'fj', ['issue', 'view', n, '--repo', plan.repo, '--json']);
  } else if (tracker === 'az') {
    const [org = ''] = plan.repo.split('/');
    rawOut = callTool(run, 'az', ['boards', 'work-item', 'show', '--id', n, '--org', `https://dev.azure.com/${org}`, '--expand', 'relations', '--output', 'json']);
  } else if (tracker === 'acli') {
    rawOut = callTool(run, 'acli', ['jira', 'workitem', 'view', `${plan.repo}-${n}`, '--fields', '*all', '--json']);
  } else {
    throw new Refused('pasted mode has no tracker CLI to read or apply');
  }

  const parsed = JSON.parse(rawOut) as Record<string, unknown>;
  if (tracker === 'acli' && (a.kind === 'labels' || a.kind === 'defer') && ticketLabels(parsed) === null) {
    throw new Error('acli printed the ticket without its labels, which the write needs to keep');
  }
  const norm = normalizeIssue(parsed, a.issue);
  let comments = norm.comments.nodes.map((c) => ({
    author: c.author?.login ?? null,
    body: c.body ?? '',
    at: c.createdAt ?? '',
  }));
  if (tracker === 'az' && (a.kind === 'comment' || a.note !== undefined) && parsed['comments'] === undefined) {
    const [org = '', project = ''] = plan.repo.split('/');
    const azCommentsRaw = callTool(run, 'az', [
      'devops', 'invoke', '--area', 'wit', '--resource', 'comments',
      '--route-parameters', `project=${project}`, `workItemId=${n}`,
      '--org', `https://dev.azure.com/${org}`,
      '--api-version', '7.1-preview.4',
      '--output', 'json',
    ]);
    const azComments = normalizeComments(JSON.parse(azCommentsRaw));
    comments = azComments.nodes.map((c) => ({
      author: c.author?.login ?? null,
      body: c.body ?? '',
      at: c.createdAt ?? '',
    }));
  }
  let blockedBy: string[] | undefined = Array.isArray(parsed['blockedBy'])
    ? parsed['blockedBy'].filter((x): x is string => typeof x === 'string')
    : undefined;
  if (a.kind === 'blocked-by' && blockedBy === undefined) {
    if (tracker === 'glab') {
      const encoded = encodeURIComponent(plan.repo);
      const linksRaw = callTool(run, 'glab', ['api', `projects/${encoded}/issues/${n}/links`]);
      const links: unknown = JSON.parse(linksRaw);
      blockedBy = Array.isArray(links)
        ? links
            .filter((l): l is Record<string, unknown> => isObject(l) && l['link_type'] === 'is_blocked_by')
            .map((l) => {
              const targetRepo = typeof l['references'] === 'object' && l['references'] !== null && typeof (l['references'] as Record<string, unknown>)['full'] === 'string'
                ? String((l['references'] as Record<string, unknown>)['full'])
                : typeof l['iid'] === 'number'
                  ? `${plan.repo}#${l['iid']}`
                  : '';
              return targetRepo;
            })
            .filter(Boolean)
        : [];
    } else if (tracker === 'az' && Array.isArray(parsed['relations'])) {
      blockedBy = parsed['relations']
        .filter((r): r is Record<string, unknown> => isObject(r) && r['rel'] === 'System.LinkTypes.Dependency-Reverse' && typeof r['url'] === 'string')
        .map((r) => {
          const m = /\/workItems\/([1-9]\d*)$/i.exec(String(r['url']));
          return m?.[1] ? `${plan.repo}#${m[1]}` : '';
        })
        .filter(Boolean);
    } else if (tracker === 'acli' && isObject(parsed['fields']) && Array.isArray(parsed['fields']['issuelinks'])) {
      blockedBy = (parsed['fields']['issuelinks'] as unknown[])
        .filter((l): l is Record<string, unknown> => {
          if (!isObject(l) || !isObject(l['inwardIssue']) || typeof l['inwardIssue']['key'] !== 'string') return false;
          if (!isObject(l['type'])) return false;
          const typeName = typeof l['type']['name'] === 'string' ? l['type']['name'] : '';
          const inward = typeof l['type']['inward'] === 'string' ? l['type']['inward'] : '';
          return same(typeName, 'Blocks') || same(inward, 'is blocked by');
        })
        .map((l) => String((l['inwardIssue'] as Record<string, unknown>)['key']));
    }
  }
  return {
    state: norm.state,
    stateReason: norm.stateReason ?? null,
    title: norm.title ?? '',
    body: norm.body ?? '',
    updatedAt: norm.updatedAt,
    labels: norm.labels.nodes,
    milestone: norm.milestone?.title ?? null,
    comments,
    ...(blockedBy !== undefined ? { blockedBy } : {}),
    ...(typeof parsed['rev'] === 'number' ? { rev: parsed['rev'] } : {}),
  };
}

// Run approved plan actions not already done in the log, with optimistic concurrency and post-write verification.
export function applyPlan(
  plan: Plan,
  log: readonly LogEntry[],
  {
    run,
    tracker: trackerOverride,
    now = () => new Date(),
    record,
  }: {
    readonly run: ToolRunner;
    readonly tracker?: TrackerKind | undefined;
    readonly now?: (() => Date) | undefined;
    readonly record: (e: LogEntry) => void;
  },
): ApplyResult {
  checkLog(plan, log);
  const tracker = inferTracker(plan.repo, trackerOverride ?? plan.tracker);
  if (tracker === 'pasted') {
    throw new Refused('pasted mode has no tracker CLI; apply approved actions manually');
  }

  const entries: LogEntry[] = [...log];
  const doneIds = () => new Set(entries.filter((e) => e.plan === plan.id && e.result === 'done').map((e) => e.action));
  const note = (a: Action, result: LogEntry['result'], extra: { why?: string; updatedAt?: string } = {}) => {
    const entry: LogEntry = { plan: plan.id, repo: plan.repo, action: a.id, kind: a.kind, issue: a.issue, result, ...extra, at: now().toISOString() };
    record(entry);
    entries.push(entry);
  };

  const notApproved = plan.actions.filter((a) => a.approved !== true).map((a) => a.id);
  const pending = runOrder(plan.actions).filter((a) => a.approved === true && !doneIds().has(a.id));

  let me = '';
  if (pending.length && tracker === 'gh') {
    me = callTool(run, 'gh', ['api', 'user', '--jq', '.login']).trim();
    const access = callTool(run, 'gh', ['repo', 'view', plan.repo, '--json', 'viewerPermission', '--jq', '.viewerPermission']).trim();
    if (!WRITERS.includes(access)) {
      throw new Error(`the gh user has ${access || 'no'} access to ${plan.repo}; applying needs triage or higher`);
    }
    if (pending.some((a) => a.reason === 'duplicate')) {
      const helpText = callTool(run, 'gh', ['issue', 'close', '--help']);
      if (!helpText.includes('--duplicate-of')) {
        throw new Error('this gh cannot close as duplicate (no --duplicate-of); update gh and rerun');
      }
    }
  }

  let stopped: string | null = null;
  for (const a of pending) {
    if (stopped) break;
    try {
      if (a.kind === 'close' && a.reason === 'duplicate') {
        const open = plan.actions.filter((c) => c.issue === a.duplicateOf && !doneIds().has(c.id));
        if (open.length) {
          note(a, 'skipped', { why: `actions on #${a.duplicateOf} not done: ${open.map((c) => c.id).join(', ')}` });
          continue;
        }
      }
      const probe = buildActionCall(plan, a, tracker, '0');
      if (probe.unsupported) {
        note(a, 'skipped', { why: probe.unsupported });
        continue;
      }

      const before = viewIssue(plan, a, tracker, run);
      if (shows(before, plan, a, me, tracker)) {
        note(a, 'done', { why: 'found in place' });
        continue;
      }
      if (a.kind === 'close' && before.state === 'CLOSED') {
        note(a, 'skipped', { why: `already closed as ${String(before.stateReason ?? 'CLOSED')}` });
        continue;
      }

      const loggedUpdatedAt = entries.toReversed().find((e) => e.plan === plan.id && e.issue === a.issue && e.updatedAt)?.updatedAt;
      const plannedMs = Date.parse(a.updatedAt);
      const loggedMs = loggedUpdatedAt !== undefined ? Date.parse(loggedUpdatedAt) : NaN;
      const expectedMs = Number.isNaN(loggedMs) ? plannedMs : Math.max(plannedMs, loggedMs);
      const own = a.note !== undefined ? marked(before, plan, a, me)?.at : undefined;
      const ownMs = own ? Date.parse(own) : NaN;
      const limit = Number.isNaN(ownMs) ? expectedMs : Math.max(expectedMs, ownMs);
      if (!(Date.parse(before.updatedAt) <= limit)) {
        note(a, 'skipped', { why: `changed since the plan (updatedAt ${before.updatedAt})` });
        continue;
      }

      if (a.note !== undefined && !posted(before, plan, a, me)) {
        const commentCall = buildCommentCall(plan, a, a.note, tracker);
        callTool(run, commentCall.program, commentCall.args, commentCall.stdin);
      }

      let blockerIdValue = '';
      if (a.kind === 'blocked-by' && probe.lookup) {
        blockerIdValue = callTool(run, probe.lookup.program, probe.lookup.args).trim();
        if (!blockerIdValue) throw new Error(`no issue id for ${refOf(plan, a, tracker)}`);
      }
      const beforeMarkers = a.kind === 'comment' ? markerCount(before, plan, a) : undefined;
      const built = buildActionCall(plan, a, tracker, blockerIdValue, before.labels.map((l) => l.name), before.rev);
      callTool(run, built.program, built.args, built.stdin);

      const after = viewIssue(plan, a, tracker, run);
      if (shows(after, plan, a, me, tracker, beforeMarkers)) note(a, 'done', { updatedAt: after.updatedAt });
      else note(a, 'failed', { why: 'a fresh read does not show the change' });
    } catch (e) {
      note(a, 'failed', { why: firstLine(e) });
      if (e instanceof RateLimited) stopped = firstLine(e);
    }
  }

  const done = doneIds();
  const remaining = pending.filter((a) => !done.has(a.id)).map((a) => a.id);
  const ran = entries.slice(log.length);
  return {
    done: ran.filter((e) => e.result === 'done').map((e) => e.action),
    skipped: ran.filter((e) => e.result === 'skipped').map((e) => ({ id: e.action, ...(e.why !== undefined ? { why: e.why } : {}) })),
    failed: ran.filter((e) => e.result === 'failed').map((e) => ({ id: e.action, ...(e.why !== undefined ? { why: e.why } : {}) })),
    notApproved,
    remaining,
    stopped,
  };
}

// Merge several models' verdict files into per-issue votes, strict majority (>50%) and agreement count.
export function panel(files: readonly unknown[]): { issue: number; votes: Record<string, string>; majority: string | null; agreement: number }[] {
  if (files.length < 2) throw new BadInput('a panel needs two verdict files or more');
  const votes = new Map<number, Record<string, string>>();
  const models = new Set<string>();
  for (const [i, file] of files.entries()) {
    if (!isObject(file) || typeof file['model'] !== 'string' || !ID.test(file['model']) || !isObject(file['verdicts'])) {
      throw new BadInput(`verdict file ${i + 1}: needs model, letters, digits, dot, dash or underscore, and verdicts per issue number`);
    }
    const model = file['model'];
    if (models.has(model)) throw new BadInput(`verdict file ${i + 1}: model ${model} is in another file too`);
    models.add(model);
    for (const [key, verdict] of Object.entries(file['verdicts'])) {
      const issue = Number(key);
      if (!/^[1-9]\d*$/.test(key) || !Number.isSafeInteger(issue) || !isObject(verdict) || typeof verdict['status'] !== 'string' || !(STATUSES as readonly string[]).includes(verdict['status'])) {
        throw new BadInput(`verdict file ${i + 1}: issue ${key} needs an issue number and a status of ${STATUSES.join(', ')}`);
      }
      votes.set(issue, { ...votes.get(issue), [model]: verdict['status'] });
    }
  }
  return [...votes.entries()].sort(([x], [y]) => x - y).map(([issue, byModel]) => {
    const counts = new Map<string, number>();
    for (const status of Object.values(byModel)) counts.set(status, (counts.get(status) ?? 0) + 1);
    const ranked = [...counts.entries()].sort(([, x], [, y]) => y - x);
    const [top] = ranked;
    return { issue, votes: byModel, majority: top && top[1] * 2 > files.length ? top[0] : null, agreement: top?.[1] ?? 0 };
  });
}

// Parse a model's spec check reply: rewrite when any criterion scores under 4 or confidence is under 70.
export function specCheck(reply: unknown): { rewrite: boolean; low: string[]; confidence: number } {
  const scores = isObject(reply) && isObject(reply['scores']) ? reply['scores'] : null;
  const confidence = isObject(reply) ? reply['confidence'] : undefined;
  const validScore = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5;
  if (!scores || !CRITERIA.every((c) => validScore(scores[c])) || typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 100) {
    throw new BadInput(`the reply needs scores of ${CRITERIA.join(', ')}, each 1 to 5, and confidence from 0 to 100`);
  }
  const low = CRITERIA.filter((c) => (scores[c] as number) < 4);
  return { rewrite: low.length > 0 || confidence < 70, low, confidence };
}

// --- Local ledger hygiene ---

const git = (root: string, ...args: string[]): string =>
  execFileSync(...gitArgs(root, args), { ...gitOptions(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function readRegularNoFollow(path: string): string | null {
  let fd: number;
  try {
    fd = openNoFollow(path, constants.O_RDONLY);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return null;
    if (code === 'ELOOP') throw new Refused(`${path} is a link`);
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Refused(`${path} is not a regular file`);
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

// Local ledger folder: refuse links, tracked files or .gitignore rules that unignore it; ensure info/exclude covers it.
function ledgerDir(root: string): string {
  const paths = [
    'inventory.json', 'inventory.partial.json', 'ledger.json', 'plan.json', 'applied.json',
    `inventory.json.${process.pid}.tmp`, `inventory.partial.json.${process.pid}.tmp`, `applied.json.${process.pid}.tmp`,
  ].map((name) => `${BASE}/${name}`);
  return prepareLocalFolder(root, BASE, { paths }).dir;
}

function writeJson(dir: string, name: string, value: unknown): void {
  const temp = join(dir, `${name}.${process.pid}.tmp`);
  rmSync(temp, { force: true });
  try {
    writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    renameSync(temp, join(dir, name));
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
}

function readLog(dir: string): LogEntry[] {
  const text = readRegularNoFollow(join(dir, 'applied.json'));
  if (text === null) return [];
  const doc: unknown = JSON.parse(text);
  if (!isObject(doc) || !Array.isArray(doc['entries'])) throw new BadInput(`${BASE}/applied.json has no entries list`);
  return doc['entries'] as LogEntry[];
}

function checkExecution(dir: string): void {
  let execution: unknown;
  try {
    const text = readRegularNoFollow(join(dir, 'ledger.json'));
    execution = text === null ? undefined : (JSON.parse(text) as { settings?: { execution?: unknown } }).settings?.execution;
  } catch (e) {
    if (e instanceof Refused) throw e;
    execution = undefined;
  }
  if (execution !== APPLIES) {
    throw new Refused(`the ledger's settings.execution is ${typeof execution === 'string' ? execution : 'not set'}: only ${APPLIES} applies a plan (apply.md)`);
  }
}

function ghWriters(repo: string, run: ToolRunner): (login: string) => boolean {
  const known = new Map<string, boolean>();
  return (login: string) => {
    if (!known.has(login)) {
      let write = false;
      if (LOGIN.test(login)) {
        try {
          const perm = callTool(run, 'gh', ['api', `repos/${repo}/collaborators/${login}/permission`, '--jq', '.permission']).trim();
          write = perm === 'admin' || perm === 'write';
        } catch (e) {
          if (e instanceof RateLimited) throw e;
        }
      }
      known.set(login, write);
    }
    return known.get(login) === true;
  };
}

function runCli(argv: readonly string[], cwd: string, print: (s: string) => void): number {
  const usage = `usage: node backlog.mts fetch <repo-or-target> [--tracker gh|glab|tea|fj|az|acli|pasted] [--state open|closed|all] [--from <file>] [--trusted-only] | apply --plan <file> [--tracker <name>] [--apply] | panel <verdict file> <verdict file>... | spec <reply file> | ready-check <body file> [--json] | ${RISK_LABEL_USAGE} | mode [--json]`;
  if (argv[0] === 'risk-label') return riskLabelCommand(argv.slice(1), print);
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        state: { type: 'string' },
        tracker: { type: 'string' },
        from: { type: 'string' },
        plan: { type: 'string' },
        apply: { type: 'boolean' },
        'trusted-only': { type: 'boolean' },
        json: { type: 'boolean' },
      },
    });
  } catch (e) {
    throw new BadInput(`${firstLine(e)}; ${usage}`);
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  const now = () => new Date();
  const trackerHint = values.tracker !== undefined ? inferTracker('owner/repo', values.tracker as TrackerKind) : undefined;
  const jsonFile = (file: string): unknown => {
    try {
      return JSON.parse(readRegularFile(file));
    } catch (e) {
      if (e instanceof BadInput) throw e;
      throw new BadInput(`${file}: ${firstLine(e)}`);
    }
  };

  if (command === 'mode' && rest.length === 0 && !values.state && !values.tracker && !values.from && !values.plan && !values.apply && !values['trusted-only']) {
    const result = detectMode({ cwd });
    if (values.json) {
      print(printable(result));
    } else {
      const available = Object.entries(result.trackers).filter(([, p]) => p !== null).map(([name]) => name);
      print(`mode: ${result.mode}${result.cedarloom ? ` (${result.cedarloom.version === undefined ? 'version unknown' : `v${result.cedarloom.version}`})` : ''}`);
      print(`trackers: ${available.length > 0 ? available.join(', ') : 'none'}`);
    }
    return 0;
  }

  if (command === 'ready-check' && rest.length === 1 && !values.state && !values.tracker && !values.from && !values.plan && !values.apply && !values['trusted-only']) {
    return readyCommand(rest[0] ?? '', values.json === true, print);
  }

  if (command === 'fetch' && rest.length === 1 && !values.plan && !values.apply && !values.json) {
    const rawState = values.state ?? 'open';
    if (!(STATES as readonly string[]).includes(rawState)) throw new BadInput(`--state must be one of ${STATES.join(', ')}`);
    const state = rawState as IssueStateFilter;
    const rawTarget = rest[0] ?? '';
    const only = values['trusted-only'] === true;
    const root = git(cwd, 'rev-parse', '--show-toplevel');
    const dir = ledgerDir(root);
    let fetched: InventoryResult;
    if (values.from !== undefined) {
      if (trackerHint !== undefined && trackerHint !== 'pasted') {
        throw new BadInput(`--from reads a pasted export and cannot be combined with --tracker ${trackerHint}`);
      }
      if (only) throw new Refused('--trusted-only requires GitHub collaborator permissions (gh) or CedarLoom');
      fetched = importExport(rawTarget, state, readRegularFile(values.from), now);
    } else {
      const resolvedTracker = inferTracker(rawTarget, trackerHint);
      if (only && resolvedTracker !== 'gh') {
        throw new Refused(`--trusted-only is supported on gh in standalone mode (requested ${resolvedTracker}); use CedarLoom for other providers`);
      }
      fetched = fetchIssues(rawTarget, state, realRunner, now, { tracker: resolvedTracker });
    }
    const issues = only ? trustedOnly(fetched.issues, ghWriters(fetched.repo, realRunner)) : fetched.issues;
    const inventory = {
      ...fetched,
      trustedOnly: only,
      issues,
      baseline: { commit: git(root, 'rev-parse', 'HEAD'), branch: git(root, 'rev-parse', '--abbrev-ref', 'HEAD') },
    };
    const name = inventory.complete ? 'inventory.json' : 'inventory.partial.json';
    writeJson(dir, name, inventory);
    if (inventory.complete) rmSync(join(dir, 'inventory.partial.json'), { force: true });
    print(printable({
      file: `${BASE}/${name}`,
      tracker: inventory.tracker,
      issues: inventory.issues.length,
      viewerPermission: inventory.viewerPermission,
      trustedOnly: only,
      complete: inventory.complete,
      failures: inventory.failures,
    }));
    return inventory.complete ? 0 : 1;
  }

  if (command === 'apply' && rest.length === 0 && values.plan && !values.state && !values.from && !values['trusted-only'] && !values.json) {
    const plan = parsePlan(jsonFile(values.plan), trackerHint, riskPrefix({ cwd }).prefix);
    const dir = ledgerDir(git(cwd, 'rev-parse', '--show-toplevel'));
    const log = readLog(dir);
    if (!values.apply) {
      print(printable({ dryRun: true, actions: preview(plan, log, trackerHint) }));
      return 0;
    }
    checkExecution(dir);
    const all = [...log];
    const result = applyPlan(plan, log, {
      run: realRunner,
      tracker: trackerHint,
      now,
      record: (e) => {
        all.push(e);
        writeJson(dir, 'applied.json', { entries: all });
      },
    });
    print(printable(result));
    return result.failed.length || result.skipped.length || result.remaining.length ? 1 : 0;
  }

  const bare = !values.state && !values.tracker && !values.from && !values.plan && !values.apply && !values['trusted-only'] && !values.json;
  if (command === 'panel' && bare) {
    print(printable(panel(rest.map(jsonFile))));
    return 0;
  }
  if (command === 'spec' && bare && rest.length === 1) {
    const result = specCheck(jsonFile(rest[0] ?? ''));
    print(printable(result));
    return result.rewrite ? 1 : 0;
  }

  throw new BadInput(usage);
}

if (isMain(import.meta.url) && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = runCli(process.argv.slice(2), process.cwd(), console.log);
  } catch (e) {
    console.error(printable(firstLine(e)));
    process.exitCode = e instanceof Refused || e instanceof RateLimited ? 1 : e instanceof BadInput ? 2 : 3;
  }
}

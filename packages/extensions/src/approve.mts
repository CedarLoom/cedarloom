// The owner's decisions on an extension: approving it after showing its source, commit, contributions and files, and granting or
// revoking that the app runs an action without asking.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { FULL_SHA } from '@cedarloom/contracts/manifest';
import { isBuiltIn } from '@cedarloom/contracts/built-in';
import { ID, NAME, parseUrl } from '@cedarloom/contracts/names';

import { escaped } from '@cedarloom/shared/child';
import { gitProgram } from '@cedarloom/shared/git';
import { withLock } from '@cedarloom/shared/lock';
import { commitArg, commitOption, parseFlags, type Runtime } from './command-line.mts';
import { changedFiles, fileFacts } from './facts.mts';
import { flowFacts } from './flows.mts';
import { dropGrants, type ExtensionRecord, fail, isApproved, LOCK_WAIT_MS, nextFolder, orFail, outsideOnly, own, readMap, readRecords, recordOf, storeDir, storeWith, swapFolder, usage, writeMap, writeRecords } from './store.mts';
import { offReason } from './built-in.mts';
import { storedManifest, storeLock, verifyApprovedFolder, verifyStoreDir } from './verify.mts';
import { isObject } from '@cedarloom/shared/is-object';

// A review nobody can read to its end approves nothing.
const MAX_REVIEW_BYTES = 1024 * 1024;

function formatContributionLines(manifest: Record<string, unknown>): string[] {
  const lines: string[] = [];
  const formatArgv = (v: unknown) => (Array.isArray(v) ? v.map((item) => escaped(String(item))).join(' ') : '');
  const listOf = (point: string) => {
    const raw = own(manifest, point);
    return Array.isArray(raw) ? raw.filter(isObject) : [];
  };
  for (const e of listOf('commands')) {
    lines.push(`  commands: ${escaped(String(own(e, 'name') ?? ''))} (${formatArgv(own(e, 'argv'))}${own(e, 'repos') === true ? ', gets the watched repositories and the paths of their clones' : ''}) - ${escaped(String(own(e, 'description') ?? ''))}`);
  }
  for (const e of listOf('views')) {
    const slot = own(e, 'slot');
    const refresh = own(e, 'refresh');
    lines.push(`  views: ${escaped(String(own(e, 'name') ?? ''))} (${escaped(String(own(e, 'kind') ?? ''))} -> ${escaped(String(own(e, 'command') ?? ''))}${typeof slot === 'string' ? `, slot ${escaped(slot)}` : ''}${typeof refresh === 'number' ? `, the watcher runs it every ${refresh} minutes` : ''})`);
  }
  for (const e of listOf('actions')) {
    const view = own(e, 'view');
    const slot = own(e, 'slot');
    const when = own(e, 'when');
    const row = own(e, 'row');
    const timeout = own(e, 'timeout');
    const target = typeof slot === 'string' ? `slot ${escaped(slot)}` : `view ${escaped(String(view ?? ''))}`;
    const whenParts = isObject(when)
      ? Object.entries(when)
          .filter(([k]) => !k.startsWith('//'))
          .map(([k, v]) => `${escaped(k)}=${Array.isArray(v) ? v.map((item) => escaped(String(item))).join('|') : escaped(String(v))}`)
      : [];
    const meta = [
      target,
      ...(whenParts.length ? [`when ${whenParts.join(', ')}`] : []),
      ...(typeof row === 'string' ? [`row ${escaped(row)}`] : []),
      ...(typeof own(e, 'role') === 'string' ? [`role ${escaped(own(e, 'role') as string)}`] : []),
      ...(typeof timeout === 'number' ? [`runs up to ${timeout} seconds${own(e, 'reply') === undefined ? '' : ' and takes replies while it runs'}`] : []),
      formatArgv(own(e, 'argv')),
    ].join(', ');
    lines.push(`  actions: ${escaped(String(own(e, 'name') ?? ''))} (${meta}) - ${escaped(String(own(e, 'description') ?? ''))}`);
  }
  for (const e of listOf('settings')) {
    const slot = own(e, 'slot');
    lines.push(`  settings: ${escaped(String(own(e, 'name') ?? ''))}${typeof slot === 'string' ? ` (slot ${escaped(slot)})` : ''} - ${escaped(String(own(e, 'description') ?? ''))}`);
  }
  for (const e of listOf('providers')) {
    lines.push(`  providers: ${escaped(String(own(e, 'name') ?? ''))} (capability ${escaped(String(own(e, 'capability') ?? ''))}, ${formatArgv(own(e, 'argv'))})`);
  }
  for (const e of listOf('themes')) {
    lines.push(`  themes: ${escaped(String(own(e, 'name') ?? ''))} (${escaped(String(own(e, 'scheme') ?? ''))}, colors only) - ${escaped(String(own(e, 'title') ?? ''))}`);
  }
  for (const e of listOf('agentPlugins')) {
    lines.push(`  agentPlugins: ${escaped(String(own(e, 'name') ?? ''))} (path ${escaped(String(own(e, 'path') ?? ''))})`);
  }
  for (const e of listOf('flows')) lines.push(`  flows: ${escaped(String(own(e, 'name') ?? ''))}`);
  for (const e of listOf('checks')) {
    const pts = Array.isArray(own(e, 'points')) ? (own(e, 'points') as unknown[]).map((p) => escaped(String(p))).join(', ') : '';
    lines.push(`  checks: ${escaped(String(own(e, 'name') ?? ''))} (points ${pts}, ${formatArgv(own(e, 'argv'))})`);
  }
  return lines;
}

async function readPromptLine(prompt: string, input: NodeJS.ReadableStream, writeOut: (s: string) => void): Promise<string | undefined> {
  writeOut(prompt);
  const rl = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of rl) return line;
    return undefined;
  } finally {
    rl.close();
  }
}

function parseApproveArgs(args: string[]): { id: string; confirm: string | undefined; expected: string | undefined; dryRun: boolean } {
  const form = 'ext approve <id> [--commit <sha>] [--confirm <id> | --dry-run]';
  const { values, positionals } = parseFlags(args, { commit: { type: 'string' }, confirm: { type: 'string' }, 'dry-run': { type: 'boolean' } }, form);
  const dryRun = values['dry-run'] === true;
  const [id] = positionals;
  const confirm = values.confirm;
  if (positionals.length > 1 || confirm === '' || (dryRun && confirm !== undefined)) usage(form);
  if (id === undefined || !ID.test(id)) usage(`ext approve: invalid extension id: ${escaped(id ?? '')}`);
  return { id, confirm, expected: commitOption(values.commit, 'ext approve'), dryRun };
}

// approve <id>: shows the version that waits for approval, the fetched one of an update where there is one, and approves it once
// the id confirms it. With --dry-run it shows the same and approves nothing.
export async function approveExtension(args: string[], rt: Runtime): Promise<void> {
  const { id, confirm, expected, dryRun } = parseApproveArgs(args);
  outsideOnly(id);
  const store = storeDir(rt.env);
  const realStore = orFail(() => verifyStoreDir(store)) ?? fail(`${id} is not in the store`);
  const record = own(readRecords(realStore), id);
  if (record === undefined) fail(`${id} is not in the store`);
  if (!isObject(record)) fail(`extensions.json: invalid record for ${id}`);
  const source = own(record, 'source');
  const next = own(record, 'next');
  const shown = next === undefined ? record : next;
  const commit = isObject(shown) ? own(shown, 'commit') : undefined;
  if (!isObject(shown) || typeof source !== 'string' || parseUrl(source) === null || typeof commit !== 'string' || !FULL_SHA.test(commit)) {
    fail(`extensions.json: invalid record for ${id}`);
  }
  const manifest = orFail(() => storedManifest(id, own(shown, 'manifest')));
  if (expected !== undefined && expected !== commit) fail(`${id} is at commit ${commit}, not ${expected}`);
  const git = gitProgram() ?? fail('git is in no absolute folder of PATH');
  const entries = readdirSync(realStore);
  const verified = orFail(() => {
    try { return verifyApprovedFolder(realStore, realStore, entries, id, commit, manifest, git, next === undefined ? id : nextFolder(id)); } catch (e) {
      throw new Error(`${(e as Error).message}; fetch it again with cedarloom ext update ${id}`);
    }
  });
  const facts = orFail(() => [...(next === undefined ? [] : changesSince(record, () => {
    const { commit: used, manifest: usedManifest } = record as ExtensionRecord;
    return changedFiles(verifyApprovedFolder(realStore, realStore, entries, id, used, usedManifest, git), verified);
  })), ...flowFacts(verified, rt.env), ...fileFacts(id, verified)]);

  const recordSnapshot = JSON.stringify(record);
  const version = String(own(manifest, 'version') ?? '');
  const description = String(own(manifest, 'description') ?? '');

  const contribLines = formatContributionLines(manifest);
  const review = [
    `${escaped(id)} ${escaped(version)}`,
    `Source: ${escaped(source)}`,
    `Commit: ${commit}`,
    `Description: ${escaped(description)}`,
    ...(contribLines.length ? ['Contributions:', ...contribLines] : ['Contributions: none']),
    ...facts.map((line) => escaped(line)),
    '',
  ].join('\n');
  if (Buffer.byteLength(review) > MAX_REVIEW_BYTES) fail(`${id} has more to review than 1 MB, so it cannot be approved`);
  rt.stdout(review);
  if (dryRun) return;

  rt.stdout(`WARNING: ${escaped(id)} is outside code. Only approve code you have reviewed.\n`);
  if (confirm !== undefined) {
    if (confirm !== id) fail(`confirmation did not match ${id}`);
  } else {
    if (!rt.isTTY) fail(`ext approve requires an interactive terminal or --confirm ${id}`);
    const answer = await readPromptLine(`Type "${id}" to approve: `, rt.stdin, rt.stdout);
    if (answer === undefined || answer.trim() !== id) fail('Approval cancelled.');
  }

  withLock(storeLock(realStore), () => {
    const records = readRecords(realStore);
    const cur = own(records, id);
    const from = next === undefined ? id : nextFolder(id);
    if (JSON.stringify(cur) !== recordSnapshot || !readdirSync(realStore).includes(from)) fail(`${id} changed while waiting for approval; run ext approve ${id} again`);
    const { next: _, ...rest } = cur as ExtensionRecord;
    const now = new Date().toISOString();
    const updated = { ...records, [id]: { ...rest, commit, manifest, approved: true, approvedAt: now, approvedCommit: commit, ...(next === undefined ? {} : { updated: now }) } };
    if (next === undefined) return writeRecords(realStore, updated);
    // Grants hold for the commit they were given at.
    dropGrants(realStore, id);
    swapFolder(realStore, id, join(realStore, from), updated);
  }, LOCK_WAIT_MS);

  rt.stdout(`Approved ${id} at ${commit}.\n`);
}

// The files that changed since the approved commit, or why they cannot be compared: its copy may be damaged, which an approval replaces.
function changesSince(record: Record<string, unknown>, compare: () => string[]): string[] {
  const used = String(own(record, 'commit'));
  try {
    return [`Files changed since ${used}, which stays in use until you approve this one:`, ...compare().map((line) => `  ${line}`)];
  } catch (e) {
    return [`Files changed since ${used}: cannot be compared: ${e instanceof Error ? e.message : String(e)}`];
  }
}

function parseGrantArgs(verb: 'grant' | 'revoke', args: string[]): { id: string; action: string; commit?: string } {
  const usageText = verb === 'grant' ? 'ext grant <id> <action> [--commit <sha>]' : 'ext revoke <id> <action>';
  const { values, positionals: rest } = parseFlags(args, { commit: { type: 'string' } }, usageText);
  const commit = values.commit === undefined ? undefined : commitArg(values.commit, usageText);
  if (rest.length !== 2 || (verb === 'revoke' && commit !== undefined)) usage(usageText);
  const [id, action] = rest as [string, string];
  if (!ID.test(id)) usage(`ext ${verb}: invalid extension id: ${escaped(id)}`);
  if (!NAME.test(action)) usage(`ext ${verb}: invalid action name: ${escaped(action)}`);
  return { id, action, ...(commit === undefined ? {} : { commit }) };
}

// grant <id> <action>: the app runs that action of the approved commit without asking. An action with an input or a timeout
// is refused: the app asks for its value, or follows its run, in the confirmation each time. With --commit, an extension at another
// commit than the caller read is refused, so a decision on one commit grants nothing at the next.
export function grantAction(args: string[], rt: Runtime): void {
  const { id, action, commit: expected } = parseGrantArgs('grant', args);
  const realStore = storeWith(id, rt.env);
  const granted = withLock(storeLock(realStore), () => {
    const rec = recordOf(id, rt.env);
    const commit = own(rec, 'commit');
    if (!isApproved(rec) || typeof commit !== 'string') {
      fail(isBuiltIn(id) ? offReason(id, rt.env) : `${id} is not approved; run cedarloom ext approve ${id} first`);
    }
    if (expected !== undefined && expected !== commit) fail(`${id} is at commit ${commit}, not ${expected}`);
    const manifest = own(rec, 'manifest');
    const actions = isObject(manifest) ? own(manifest, 'actions') : undefined;
    const entry = Array.isArray(actions) ? actions.find((a) => isObject(a) && own(a, 'name') === action) : undefined;
    if (!isObject(entry)) fail(`${id} has no action ${escaped(action)}`);
    if (own(entry, 'input') !== undefined || own(entry, 'timeout') !== undefined) {
      fail(`${id} action ${action} takes an input or runs long, so the app asks before each run`);
    }
    const grants = readMap(realStore, 'grants.json');
    grants[id] = { ...(Object.hasOwn(grants, id) ? grants[id] : {}), [action]: commit };
    writeMap(realStore, 'grants.json', grants);
    return commit;
  }, LOCK_WAIT_MS);
  rt.stdout(`Granted ${id} ${action} at ${granted}: the app runs it without asking until the extension changes or you run cedarloom ext revoke ${id} ${action}.\n`);
}

// revoke <id> <action>: the app asks before each run of that action again.
export function revokeAction(args: string[], rt: Runtime): void {
  const { id, action } = parseGrantArgs('revoke', args);
  const realStore = storeWith(id, rt.env);
  withLock(storeLock(realStore), () => {
    const grants = readMap(realStore, 'grants.json');
    const extGrants = Object.hasOwn(grants, id) ? grants[id]! : {};
    if (!Object.hasOwn(extGrants, action)) fail(`${id} action ${action} has no grant`);
    delete extGrants[action];
    if (Object.keys(extGrants).length) grants[id] = extGrants;
    else delete grants[id];
    writeMap(realStore, 'grants.json', grants);
  }, LOCK_WAIT_MS);
  rt.stdout(`Revoked ${id} ${action}: the app asks before each run again.\n`);
}

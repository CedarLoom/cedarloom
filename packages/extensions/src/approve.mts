// The owner's decisions on an extension: approving it after showing its source, commit, catalog status and contributions, and granting or
// revoking that the app runs an action without asking.
import { readdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { FULL_SHA, manifestErrors } from '@cedarloom/contracts/manifest';
import { ID, NAME, parseUrl } from '@cedarloom/contracts/names';
import { isObject } from '@cedarloom/contracts/schema';
import { escaped } from '@cedarloom/shared/child';
import { withLock } from '@cedarloom/shared/lock';
import { catalogStatus } from './catalog.mts';
import { commitArg, commitOption, loadCatalogOrFail, parseFlags, type Runtime } from './command-line.mts';
import { CliError, type ExtensionRecord, fail, LOCK_WAIT_MS, own, readMap, readRecords, storeDir, usage, writeMap, writeRecords } from './store.mts';
import { storeLock, verifyStoreDir } from './verify.mts';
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
  for (const e of listOf('agentPlugins')) {
    lines.push(`  agentPlugins: ${escaped(String(own(e, 'name') ?? ''))} (path ${escaped(String(own(e, 'path') ?? ''))})`);
  }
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

function parseApproveArgs(args: string[]): { id: string; yes: boolean; confirm: string | undefined; expected: string | undefined } {
  const form = 'ext approve <id> [--commit <sha>] [--yes | --confirm <id>]';
  const { values, positionals } = parseFlags(args, { commit: { type: 'string' }, yes: { type: 'boolean' }, confirm: { type: 'string' } }, form);
  const [id] = positionals;
  const yes = values.yes ?? false, confirm = values.confirm;
  if (positionals.length > 1 || (yes && confirm !== undefined) || confirm === '') usage(form);
  if (id === undefined || !ID.test(id)) usage(`ext approve: invalid extension id: ${escaped(id ?? '')}`);
  return { id, yes, confirm, expected: commitOption(values.commit, 'ext approve') };
}

export async function approveExtension(args: string[], rt: Runtime): Promise<void> {
  const { id, yes, confirm, expected } = parseApproveArgs(args);
  const catalog = loadCatalogOrFail(rt.catalogFile);
  const store = storeDir(rt.env);
  const initialRecords = readRecords(store);
  if (!Object.hasOwn(initialRecords, id)) fail(`${id} is not in the store`);
  const record = initialRecords[id];
  if (!isObject(record)) fail(`extensions.json: invalid record for ${id}`);
  const source = own(record, 'source');
  const commit = own(record, 'commit');
  const manifest = own(record, 'manifest');
  if (
    typeof source !== 'string' || parseUrl(source) === null
    || typeof commit !== 'string' || !FULL_SHA.test(commit)
    || !isObject(manifest) || manifestErrors(manifest).length > 0 || own(manifest, 'id') !== id
  ) {
    fail(`extensions.json: invalid record for ${id}`);
  }
  if (expected !== undefined && expected !== commit) fail(`${id} is at commit ${commit}, not ${expected}`);
  try {
    if (!readdirSync(store).some((e) => e.toLowerCase() === id)) fail(`${id} folder is missing from the store`);
  } catch (e) {
    if (e instanceof CliError) throw e;
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') fail(`${id} is not in the store`);
    throw e;
  }

  const status = catalogStatus(catalog, id, source, commit);
  const manifestSnapshot = JSON.stringify(manifest);
  const version = String(own(manifest, 'version') ?? '');
  const description = String(own(manifest, 'description') ?? '');
  const catalogLine = status === 'match'
    ? 'Catalog: approved catalog match'
    : status === 'different-commit'
      ? 'Catalog: different commit from approved catalog'
      : 'Catalog: NOT in approved catalog (unreviewed outside code)';

  rt.stdout(`${escaped(id)} ${escaped(version)}\n`);
  rt.stdout(`Source: ${escaped(source)}\n`);
  rt.stdout(`Commit: ${commit}\n`);
  rt.stdout(`${catalogLine}\n`);
  rt.stdout(`Description: ${escaped(description)}\n`);
  const contribLines = formatContributionLines(manifest);
  if (contribLines.length) {
    rt.stdout('Contributions:\n');
    for (const line of contribLines) rt.stdout(`${line}\n`);
  } else {
    rt.stdout('Contributions: none\n');
  }

  if (status === 'match') {
    if (confirm !== undefined) {
      if (confirm !== id) fail(`confirmation did not match ${id}`);
    } else if (!yes) {
      if (!rt.isTTY) fail(`ext approve requires an interactive terminal, --yes, or --confirm ${id}`);
      const answer = await readPromptLine(`Approve ${id}? [y/N]: `, rt.stdin, rt.stdout);
      if (answer === undefined || !/^(?:y|yes)$/i.test(answer.trim())) fail('Approval cancelled.');
    }
  } else {
    rt.stdout(`WARNING: ${escaped(id)} at ${commit} is not in the approved catalog. Only approve code you have reviewed.\n`);
    if (yes) usage(`${id} is not in the approved catalog; pass --confirm ${id} or type its id interactively`);
    if (confirm !== undefined) {
      if (confirm !== id) fail(`confirmation did not match ${id}`);
    } else {
      if (!rt.isTTY) fail(`ext approve requires an interactive terminal or --confirm ${id}`);
      const answer = await readPromptLine(`Type "${id}" to approve: `, rt.stdin, rt.stdout);
      if (answer === undefined || answer.trim() !== id) fail('Approval cancelled.');
    }
  }

  withLock(storeLock(store), () => {
    const records = readRecords(store);
    const cur = Object.hasOwn(records, id) ? records[id] : undefined;
    const folderPresent = readdirSync(store).some((e) => e.toLowerCase() === id);
    if (
      !isObject(cur)
      || own(cur, 'source') !== source
      || own(cur, 'commit') !== commit
      || JSON.stringify(own(cur, 'manifest')) !== manifestSnapshot
      || !folderPresent
    ) {
      fail(`${id} changed while waiting for approval; run ext approve ${id} again`);
    }
    const updated: ExtensionRecord = {
      ...cur,
      source,
      commit,
      approved: true,
      approvedAt: new Date().toISOString(),
      approvedCommit: commit,
      added: typeof own(cur, 'added') === 'string' ? (own(cur, 'added') as string) : new Date().toISOString(),
      manifest,
    };
    writeRecords(store, { ...records, [id]: updated });
  }, LOCK_WAIT_MS);

  rt.stdout(`Approved ${id} at ${commit}.\n`);
}

// The store's real folder, which a grant and a revoke need: no store means nothing is installed.
function realStoreOf(rt: Runtime, id: string): string {
  let realStore: string | null;
  try {
    realStore = verifyStoreDir(storeDir(rt.env));
  } catch (e) {
    fail(e instanceof Error ? e.message : escaped(String(e)));
  }
  if (!realStore) fail(`${id} is not in the store`);
  return realStore;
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
  const realStore = realStoreOf(rt, id);
  const granted = withLock(storeLock(realStore), () => {
    const records = readRecords(realStore);
    const rec = Object.hasOwn(records, id) ? records[id] : undefined;
    if (!isObject(rec)) fail(`${id} is not in the store`);
    const commit = own(rec, 'commit');
    if (own(rec, 'approved') !== true || typeof commit !== 'string' || !FULL_SHA.test(commit) || own(rec, 'approvedCommit') !== commit) {
      fail(`${id} is not approved; run cedarloom ext approve ${id} first`);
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
  const realStore = realStoreOf(rt, id);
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

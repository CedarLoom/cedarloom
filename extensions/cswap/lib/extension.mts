// The extension's actions over cswap's JSON (`schemaVersion` 1). They read account numbers and states only: no address
// leaves this module, and an address in cswap's own error is masked.

/** Runs cswap with these arguments, without a shell, and resolves with its standard output. */
export type Run = (args: readonly string[]) => Promise<string>;

/** What `cedarloom ext run` hands a row action: its row key and, where it declares one, its input. */
export type RowCall = { readonly [key: string]: unknown };

export type Json = Record<string, unknown>;

export const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
export const isPercent = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
// A limit as it was written, every digit kept.
const exact = (value: number): string => `${value}%`;
const SLOT = /^[1-9]\d{0,5}$/;

/** cswap's last `Error:` line, else its last line of standard error. */
export const lastError = (stderr: string): string | undefined =>
  [...stderr.matchAll(/^\s*(Error:.*\S)/gm)].at(-1)?.[1] ?? (stderr.trim().split('\n').at(-1) || undefined);

/** Hides every address in a text cswap printed. */
export const masked = (text: string): string => text.replace(/[^\s()<>]+@[^\s()<>]+\.[^\s()<>]+/g, '<address>');

// cswap's answer as an object of schemaVersion 1; its error envelope throws its message.
export function payload(text: string, what: string): Json {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error(`cswap ${what} printed no JSON`);
  }
  if (!isObject(doc) || doc['schemaVersion'] !== 1) throw new Error(`cswap ${what} printed another schemaVersion than 1`);
  const error = doc['error'];
  if (isObject(error)) throw new Error(masked(`cswap ${what}: ${String(error['message'])}`));
  return doc;
}

/**
 * `expires`: when its stored login expires, as cswap prints it, null when it does not say; a new sign-in changes it.
 * `email` stays inside the extension: it checks what cswap removed and reaches no output unmasked.
 */
export type Account = { number: number; active: boolean; off: boolean; signIn: boolean; expires: string | null; email: string };

// Whether an account needs a new sign-in: cswap says its refresh token is dead, or its stored login has expired. An expired
// access token (`token_expired`) is not one: cswap refreshes it on a later pass.
const needsSignIn = (status: string, expires: unknown, now: number): boolean =>
  status === 'relogin_required' || (typeof expires === 'string' && Date.parse(expires) <= now);

// One account of `cswap list --json`, read without its address.
function accountOf(entry: unknown, now: number): Account {
  if (!isObject(entry)) throw new Error('cswap list printed an account that is no object');
  const { number, usageStatus: status } = entry;
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || typeof status !== 'string') throw new Error('cswap list printed an account without number or usageStatus');
  const expires = typeof entry['loginExpiresAt'] === 'string' ? entry['loginExpiresAt'] : null;
  const email = typeof entry['email'] === 'string' ? entry['email'] : '';
  return { number, active: entry['active'] === true, off: entry['disabled'] === true, signIn: needsSignIn(status, expires, now), expires, email };
}

export async function listed(run: Run, now: number): Promise<Account[]> {
  const list = payload(await run(['list', '--json']), 'list')['accounts'];
  if (!Array.isArray(list)) throw new Error('cswap list printed no accounts');
  return list.map((entry) => accountOf(entry, now));
}

// The account number a row key names, as text or as a number; anything else never reaches cswap.
export function slotOf(row: unknown): string {
  const slot = typeof row === 'number' && Number.isSafeInteger(row) ? String(row) : row;
  if (typeof slot !== 'string' || !SLOT.test(slot)) throw new Error('the account key must be an account number');
  return slot;
}

// A limit in percent from 0 to 100; cswap checks its own narrower range.
function limitOf(value: unknown, name: string): number {
  if (!isPercent(value)) throw new Error(`${name} must be a number from 0 to 100`);
  return value;
}

// Runs a cswap command without --json: its error line, address masked, is the action's error.
async function command(run: Run, args: readonly string[]): Promise<void> {
  try {
    await run(args);
  } catch (error) {
    throw new Error(masked(error instanceof Error ? error.message : String(error)), { cause: error });
  }
}

/** Makes the row's account the active one; refuses one that is off or needs a new sign-in, as cswap would switch to it. */
export async function use(run: Run, { row }: RowCall, now = Date.now()): Promise<{ done: string }> {
  const slot = slotOf(row);
  const account = (await listed(run, now)).find((a) => String(a.number) === slot);
  if (!account) throw new Error(`cswap has no account ${slot}`);
  if (account.off) throw new Error(`account ${slot} is off: cswap enable ${slot} first`);
  if (account.signIn) throw new Error(`account ${slot} needs a new sign-in: use its login action, or run cswap login ${slot}`);
  const to = payload(await run(['switch', slot, '--json']), 'switch');
  const number = isObject(to['to']) ? to['to']['number'] : undefined;
  if (to['switched'] !== true && to['reason'] !== 'already-active') throw new Error(masked(`cswap did not switch: ${String(to['message'])}`));
  if (String(number) !== slot) throw new Error(`cswap switched to account ${String(number)}, not ${slot}`);
  return { done: `Account ${slot} is the active account.` };
}

/** Sets the row's account's own 5-hour limit; cswap's range error is the action's error. */
export async function setLimit(run: Run, { row, input }: RowCall): Promise<{ done: string }> {
  const slot = slotOf(row);
  const limit = limitOf(input, 'the limit');
  await command(run, ['threshold', slot, String(limit)]);
  return { done: `Account ${slot} switches away at ${exact(limit)} of its 5-hour usage.` };
}

/** Clears the row's account's own limit: it uses the global one again. */
export async function resetLimit(run: Run, { row }: RowCall): Promise<{ done: string }> {
  const slot = slotOf(row);
  await command(run, ['threshold', slot, '--unset']);
  return { done: `Account ${slot} uses the global 5-hour limit.` };
}

/** Switches the row's account on, back into cswap's rotation. */
export async function turnOn(run: Run, { row }: RowCall): Promise<{ done: string }> {
  const slot = slotOf(row);
  await command(run, ['enable', slot]);
  return { done: `Account ${slot} is on.` };
}

/**
 * Switches the row's account off, out of cswap's rotation; the active one is first switched away from by cswap's rotation,
 * which skips accounts that are off. Refuses the last account that is on.
 */
export async function turnOff(run: Run, { row }: RowCall, now = Date.now()): Promise<{ done: string }> {
  const slot = slotOf(row);
  const accounts = await listed(run, now);
  const account = accounts.find((a) => String(a.number) === slot);
  if (!account) throw new Error(`cswap has no account ${slot}`);
  if (account.off) return { done: `Account ${slot} is off.` };
  if (!accounts.some((a) => a !== account && !a.off)) throw new Error(`account ${slot} is the last account that is on: switch another one on first`);
  if (account.active) {
    const to = payload(await run(['switch', '--json']), 'switch')['to'];
    if (!isObject(to) || String(to['number']) === slot) throw new Error(`cswap did not switch away from account ${slot}, so it stays on`);
  }
  await command(run, ['disable', slot]);
  return { done: `Account ${slot} is off.` };
}

/**
 * Removes the row's account with `cswap remove N --yes`: the app's confirmation stands in for cswap's own y/N. Refuses the
 * active account, whose login Claude Code is using. A cswap without --yes refuses the option before it reads anything.
 */
export async function remove(run: Run, { row }: RowCall, now = Date.now()): Promise<{ done: string }> {
  const slot = slotOf(row);
  const account = (await listed(run, now)).find((a) => String(a.number) === slot);
  if (!account) throw new Error(`cswap has no account ${slot}`);
  if (account.active) throw new Error(`account ${slot} is the active account: switch to another one first`);
  let said: string;
  try {
    // shortcut: a `cswap move` between the list and the removal could put another account at that slot, which the check of
    // cswap's reply below then reports; upgrade once cswap removes by an account id that cannot move.
    said = await run(['remove', slot, '--yes']);
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (text.includes('unrecognized arguments: --yes')) throw new Error(`this cswap asks before it removes: run cswap remove ${slot} in a terminal`, { cause: error });
    throw new Error(masked(text), { cause: error });
  }
  if (!said.includes(`Account-${slot} (${account.email})`)) throw new Error(masked(`cswap may have removed another account than the one listed at ${slot}: ${said.trim()}`));
  return { done: `cswap removed account ${slot}.` };
}

/** Adds the account signed in on this computer, or refreshes its login when cswap has it already. */
export async function add(run: Run): Promise<{ done: string }> {
  await command(run, ['add']);
  return { done: 'cswap added the account signed in on this computer.' };
}

/** Unsets the global weekly limit: each account's weekly and model windows follow its 5-hour limit again. */
export async function resetWeeklyLimit(run: Run): Promise<{ done: string }> {
  await command(run, ['config', 'unset', 'autoswitch.weeklyThreshold']);
  return { done: "Each account's weekly limit is its 5-hour limit." };
}

/** The model groups whose weekly window also makes cswap switch away; `none` unsets them. */
export const MODEL_CHOICES = ['none', 'Fable', 'Opus', 'Fable,Opus', 'all'] as const;

/** Sets `autoswitch.model` to one of MODEL_CHOICES, or unsets it for `none`. */
export async function setModelLimits(run: Run, input: unknown): Promise<{ done: string }> {
  const models = MODEL_CHOICES.find((choice) => choice === input);
  if (models === undefined) throw new Error(`the model groups must be one of ${MODEL_CHOICES.join(', ')}`);
  await command(run, models === 'none' ? ['config', 'unset', 'autoswitch.model'] : ['config', 'set', 'autoswitch.model', models]);
  return { done: models === 'none' ? 'No model group makes cswap switch away.' : `The weekly window of ${models} also makes cswap switch away.` };
}

/** Writes the global limits stored in the extension's settings with `cswap config set`. */
export async function applyLimits(run: Run, settings: Json): Promise<{ done: string }> {
  const five = settings['five-hour-limit'];
  const weekly = settings['weekly-limit'];
  if (five === undefined && weekly === undefined) throw new Error('set five-hour-limit or weekly-limit first: cedarloom ext set cswap five-hour-limit 90');
  // Both are checked from 0 to 100 before either is written; cswap checks its own range as it writes each.
  const writes = [
    ...(five === undefined ? [] : [{ key: 'autoswitch.threshold', limit: limitOf(five, 'five-hour-limit'), of: 'the 5-hour usage' }]),
    ...(weekly === undefined ? [] : [{ key: 'autoswitch.weeklyThreshold', limit: limitOf(weekly, 'weekly-limit'), of: 'the weekly usage' }]),
  ];
  const lines = (done: typeof writes): string => done.map(({ limit, of }) => `${exact(limit)} of ${of}`).join(' and ');
  // One after the other: cswap keeps both in one settings file. A failed write names the one written before it.
  await writes.reduce(
    (before, write, at) =>
      before.then(() =>
        command(run, ['config', 'set', write.key, String(write.limit)]).catch((error: unknown) => {
          if (at === 0) throw error;
          throw new Error(`cswap now switches away at ${lines(writes.slice(0, at))}, but did not write ${write.key}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
        }),
      ),
    Promise.resolve(),
  );
  return { done: `cswap switches away at ${lines(writes)}.` };
}

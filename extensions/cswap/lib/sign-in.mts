// The extension's long-running actions: a sign-in through `cswap login [N]`, which prints a link and reads the code the
// sign-in page shows, and a key added through `cswap add-token -`, which reads the key on its standard input, never from
// an argument. They speak `cedarloom ext run`'s lines: progress and ask lines out, replies in, the output last.
import { lastError, listed, masked, type Run, type RowCall, slotOf } from './extension.mts';

type Stream = { setEncoding(encoding: 'utf8'): unknown; on(event: 'data', listener: (chunk: string) => void): unknown };

/** The part of a spawned cswap these actions use; tests pass a fake. */
export type Child = {
  readonly stdout: Stream;
  readonly stderr: Stream;
  readonly stdin: { write(data: string): unknown; end(): unknown; on(event: 'error', listener: () => void): unknown };
  on(event: 'close', listener: (code: number | null) => void): unknown;
  on(event: 'error', listener: (error: Error & { code?: string }) => void): unknown;
  kill(signal: 'SIGINT'): unknown;
};

/** Starts cswap with these arguments, without a shell. */
export type Spawn = (args: readonly string[]) => Child;

/** What an action says to `ext run`, a line each, and hears back: the next reply, parsed, or undefined once replies end. */
export type Io = { say(line: { progress: string } | { ask: string }): void; reply(): Promise<unknown> };

/** cswap as a long-running action uses it: `run` for its quick commands, `spawn` for the ones that read their input. */
export type Cswap = { run: Run; spawn: Spawn };

const MAX_OUTPUT = 1024 * 1024;
/** Claude Code prints the link within seconds; one that never comes stops the sign-in. */
const LINK_MS = 60_000;
/** A sign-in page shows its code for about ten minutes; the action's own timeout, 900 seconds, comes after. */
const SIGN_IN_MS = 840_000;
// Claude Code may wrap the link in terminal escapes: control characters end it.
const URL_PATTERN = /https:\/\/[^\s\p{Cc}]+/gu;
const SIGN_IN_HOSTS = new Set(['claude.com', 'claude.ai', 'platform.claude.com']);
const MAX_LINK = 2048;
const ENDED = Symbol('ended');
/** A sign-in code: no spaces or control characters, which would end the line early. */
const CODE = /^[^\s\p{Cc}]{1,512}$/u;
/** A Console API key or setup-token as cswap reads it: one line without spaces or control characters. */
const KEY = /^[^\s\p{Cc}]{1,4096}$/u;

/**
 * The first https link to a Claude sign-in page on a complete line of `output`, without a parameter that holds an address
 * (cswap login N fills in the account's); null while there is none.
 */
export function signInLink(output: string): string | null {
  const lines = output.slice(0, output.lastIndexOf('\n') + 1);
  for (const [match] of lines.matchAll(URL_PATTERN)) {
    const url = URL.canParse(match) ? new URL(match) : null;
    if (url?.protocol !== 'https:' || !SIGN_IN_HOSTS.has(url.hostname) || !url.pathname.endsWith('/oauth/authorize') || url.href.length > MAX_LINK) continue;
    // Collected first: deleting while iterating the parameters skips the next one.
    const held = [...url.searchParams].filter(([, value]) => value.includes('@'));
    for (const [name] of held) url.searchParams.delete(name);
    return url.href;
  }
  return null;
}

/** Hands each stream's output so far to `seen` and resolves with the exit code and standard error. */
function watch(child: Child, seen: (output: string) => void): Promise<{ code: number | null; stderr: string }> {
  const output = { stdout: '', stderr: '' };
  return new Promise((resolve, reject) => {
    for (const name of ['stdout', 'stderr'] as const) {
      child[name].setEncoding('utf8');
      child[name].on('data', (chunk) => {
        output[name] = (output[name] + chunk).slice(-MAX_OUTPUT);
        seen(output[name]);
      });
    }
    child.on('error', (error) => reject(error.code === 'ENOENT' ? new Error('cswap is not on PATH') : error));
    child.on('close', (code) => resolve({ code, stderr: output.stderr }));
    // A write after an early exit fails; the exit says why.
    child.stdin.on('error', () => {});
  });
}

/** Fails with cswap's error line, every address and `secret` hidden, unless it exited 0. */
function exited({ code, stderr }: { code: number | null; stderr: string }, args: readonly string[], secret?: string): void {
  if (code === 0) return;
  const line = lastError(stderr) ?? `cswap ${args.join(' ')} exited with ${String(code)}`;
  throw new Error(masked(secret === undefined ? line : line.replaceAll(secret, '<key>')));
}

/** Runs `cswap login [N]`: says the link it prints, asks for the code, types it in and waits for the end. `who` signs in. */
async function signIn(cswap: Cswap, slot: string | null, io: Io, who: string): Promise<void> {
  const args = slot === null ? ['login'] : ['login', slot];
  const child = cswap.spawn(args);
  let found: ((link: string) => void) | undefined;
  const link = new Promise<string>((resolve) => (found = resolve));
  const exit = watch(child, (output) => {
    const seen = signInLink(output);
    if (seen !== null) found?.(seen);
  });
  let closed = false;
  void exit.then(
    () => (closed = true),
    () => (closed = true),
  );
  // A stopped sign-in exits 0 too, having stored nothing: `stopped` says why it failed.
  let stopped: string | null = null;
  // SIGINT, not SIGTERM: cswap then stops Claude Code's sign-in and removes what it stored. The app's Stop and the action's
  // timeout kill the whole process group instead, and cswap clears what that leaves at its next login.
  const stop = (why: string): void => {
    stopped ??= why;
    child.kill('SIGINT');
  };
  const noLink = setTimeout(() => stop(`cswap ${args.join(' ')} printed no sign-in link within ${LINK_MS / 1000} seconds`), LINK_MS);
  const late = setTimeout(() => stop('the sign-in page stopped waiting for its code'), SIGN_IN_MS);
  try {
    const shown = await Promise.race([link, exit.then(() => null)]);
    clearTimeout(noLink);
    if (shown !== null) {
      io.say({ progress: `Open this link in a browser window where ${who} can sign in, a private window if another account is signed in there: ${shown}` });
      io.say({ ask: 'Enter the code the sign-in page shows.' });
      const code = await Promise.race([io.reply(), exit.then(() => ENDED)]);
      // An exit before the code: cswap's own error says why.
      if (typeof code === 'string' && CODE.test(code.trim())) child.stdin.write(`${code.trim()}\n`);
      else if (code !== ENDED) stop('no sign-in code came: one line without spaces');
    }
    const end = await exit;
    if (stopped !== null) throw new Error(stopped);
    exited(end, args);
    if (shown === null) throw new Error(`cswap ${args.join(' ')} ended without printing a sign-in link`);
  } finally {
    clearTimeout(noLink);
    clearTimeout(late);
    // A failed reply or line leaves cswap waiting for a code that never comes.
    if (!closed) child.kill('SIGINT');
  }
}

/** Signs in to the row's account again, when cswap reports that it needs it, and checks that it no longer does. */
export async function signInAgain(cswap: Cswap, io: Io, { row }: RowCall): Promise<{ done: string }> {
  const slot = slotOf(row);
  const account = (await listed(cswap.run, Date.now())).find((a) => String(a.number) === slot);
  if (!account) throw new Error(`cswap has no account ${slot}`);
  // On a healthy account cswap would replace a working login.
  if (!account.signIn) throw new Error(`account ${slot} does not need a new sign-in`);
  await signIn(cswap, slot, io, `account ${slot}`);
  const after = (await listed(cswap.run, Date.now())).find((a) => String(a.number) === slot);
  if (after?.signIn !== false) throw new Error(`cswap still reports that account ${slot} needs a new sign-in`);
  return { done: `Account ${slot} is signed in again.` };
}

/** Signs in to another account and adds it, or renews it in its own slot; the active account stays. */
export async function signInNew(cswap: Cswap, io: Io): Promise<{ done: string }> {
  const before = await listed(cswap.run, Date.now());
  await signIn(cswap, null, io, 'the account to add');
  // cswap login exits 0 having stored nothing when the browser signed in the account in use on this computer.
  const stored = (await listed(cswap.run, Date.now())).some((account) => {
    const was = before.find((old) => old.number === account.number);
    return was === undefined || (was.signIn && !account.signIn) || was.expires !== account.expires;
  });
  if (!stored) throw new Error('cswap added no account: the browser signed in to one cswap holds or this computer uses. Sign in to another one in a private window');
  return { done: 'cswap added or renewed the account that signed in.' };
}

/** Asks for an API key or setup-token and types it into `cswap add-token -`; no line, error or argument holds it. */
export async function addKey(cswap: Cswap, io: Io): Promise<{ done: string }> {
  io.say({ ask: 'Paste the API key or setup-token.' });
  const key = await io.reply();
  if (typeof key !== 'string' || !KEY.test(key.trim())) throw new Error('the key must be one line without spaces');
  const secret = key.trim();
  const args = ['add-token', '-'];
  const child = cswap.spawn(args);
  const exit = watch(child, () => {});
  child.stdin.write(`${secret}\n`);
  child.stdin.end();
  exited(await exit, args, secret);
  return { done: 'cswap added the key as a new account.' };
}

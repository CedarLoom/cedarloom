#!/usr/bin/env node
// The extension's one program. As the accounts provider `cswap/cswap`, CedarLoom runs it with `accounts`, the subcommand and
// its JSON argument, and it prints one JSON answer. `cedarloom ext run cswap <name>` runs it with the action name, a row action's
// `{"row", "input"}` as the next argument, and the extension's settings as one JSON line on standard input; a long-running
// action reads each reply as a further JSON line there. A quick action prints one JSON answer; a long-running one prints
// its progress and ask lines, then `{"output": ...}`. A refusal goes to standard error with exit status 1.
import { createInterface } from 'node:readline';
import { check, pick, read, wrap } from '../lib/accounts.mts';
import { cswapRunner, readCswap, runCswap, spawnCswap } from '../lib/cswap.mts';
import {
  add,
  applyLimits,
  isObject,
  masked,
  remove,
  resetLimit,
  resetWeeklyLimit,
  type RowCall,
  setLimit,
  setModelLimits,
  turnOff,
  turnOn,
  use,
} from '../lib/extension.mts';
import { addKey, type Cswap, type Io, signInAgain, signInNew } from '../lib/sign-in.mts';

// The JSON object a text holds, or the refusal naming what it was.
function objectOf(text: string, what: string): Record<string, unknown> {
  const value: unknown = JSON.parse(text);
  if (!isObject(value)) throw new Error(`${what} must be a JSON object`);
  return value;
}

const [name = '', call = '{}', asked = '{}'] = process.argv.slice(2);
const rowCall = (): RowCall => objectOf(call, 'the row argument');
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })[Symbol.asyncIterator]();
const settings = async (): Promise<Record<string, unknown>> => objectOf(((await lines.next()).value ?? '').trim() || '{}', 'the settings');

// CedarLoom checks the argument against its accounts schema before it runs this program.
const ACCOUNTS: Record<string, () => unknown> = {
  read: () => read(readCswap, JSON.parse(asked)),
  check: () => check(readCswap, JSON.parse(asked)),
  pick: () => pick(JSON.parse(asked)),
  wrap: () => wrap(JSON.parse(asked)),
};

const QUICK: Record<string, () => unknown> = {
  accounts: () => {
    const answer = Object.hasOwn(ACCOUNTS, call) ? ACCOUNTS[call] : undefined;
    if (!answer) throw new Error(`cswap extension: no accounts subcommand ${call}`);
    return answer();
  },
  use: () => use(runCswap, rowCall()),
  'set-limit': () => setLimit(runCswap, rowCall()),
  'reset-limit': () => resetLimit(runCswap, rowCall()),
  'turn-on': () => turnOn(runCswap, rowCall()),
  'turn-off': () => turnOff(runCswap, rowCall()),
  remove: () => remove(runCswap, rowCall()),
  add: () => add(runCswap),
  'reset-weekly-limit': () => resetWeeklyLimit(runCswap),
  // A header action's input is its own JSON argument.
  'set-model-limits': () => setModelLimits(runCswap, JSON.parse(call)),
  'apply-limits': async () => applyLimits(runCswap, await settings()),
};

// Each quick cswap call of a long-running action gets its own 25 seconds: a sign-in takes minutes between two.
const cswap: Cswap = { run: (args) => cswapRunner()(args), spawn: spawnCswap };
const io: Io = {
  say: (line) => process.stdout.write(`${JSON.stringify(line)}\n`),
  reply: async () => {
    const next = await lines.next();
    if (next.done === true) return undefined;
    try {
      return JSON.parse(next.value);
    } catch {
      // The parser's message quotes the line, which may be a key.
      throw new Error('a reply must be one JSON line, such as "text"');
    }
  },
};
const LONG: Record<string, () => Promise<unknown>> = {
  login: () => signInAgain(cswap, io, rowCall()),
  'add-login': () => signInNew(cswap, io),
  'add-key': () => addKey(cswap, io),
};

try {
  const quick = Object.hasOwn(QUICK, name) ? QUICK[name] : undefined;
  const long = Object.hasOwn(LONG, name) ? LONG[name] : undefined;
  if (quick) process.stdout.write(`${JSON.stringify(await quick())}\n`);
  else if (long) {
    await settings();
    process.stdout.write(`${JSON.stringify({ output: await long() })}\n`);
  } else throw new Error(`cswap extension: no action ${name}`);
} catch (error) {
  // The one way out of a refusal: no address in it, whatever cswap printed.
  process.stderr.write(`${masked(error instanceof Error ? error.message : String(error))}\n`);
  process.exitCode = 1;
} finally {
  await lines.return?.();
}

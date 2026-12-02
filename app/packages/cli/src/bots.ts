import { basename, join } from 'node:path';
import type { BotHomeRun, Refusal } from '@cedarloom/core';
import {
  type HomeOutcome,
  type HomeRequest,
  installBot,
  restoreBot,
  snapshotBot,
  stateDir,
  storeDir,
  undoBot,
} from '@cedarloom/use-cases';
import type { Io } from './io.ts';
import { message } from './message.ts';
import { columns, type Outcome } from './output.ts';

const textOf = ({ plan, loosening, applied, run }: BotHomeRun): string => {
  const steps =
    plan.operations.length === 0
      ? `${message('output.bots-no-steps')}\n`
      : columns(plan.operations.map(({ kind, path }) => [kind, path]));
  const loosens = columns(
    loosening.map(({ path, key, rule }) => [message('output.bots-loosening'), path, key, rule ?? '']),
  );
  const kept = plan.skipped.map(({ code, params }) => `${message(code, params)}\n`).join('');
  return `${steps}${kept}${loosens}${applied && run !== null ? `${message('output.bots-applied', { run })}\n` : ''}`;
};

// Without --yes a shown plan waits for its confirmation.
const refusalsOf = ({ result, refusal }: HomeOutcome, yes: boolean): Refusal[] => {
  if (refusal !== null) return [refusal];
  return yes || result === null ? [] : [{ code: 'cli.confirm-required', params: {} }];
};

const outcomeOf = (outcome: HomeOutcome, yes: boolean): Outcome => ({
  result: outcome.result,
  findings: outcome.findings,
  refusals: refusalsOf(outcome, yes),
  text: outcome.result === null ? '' : textOf(outcome.result),
});

const requestOf = (io: Io, name: string, yes: boolean, loosen: boolean): HomeRequest => ({
  // The user database's home folder, never HOME, so no variable moves the root.
  account: io.accountHome(),
  name,
  // Named apart from a project store at the same folder, as its journal paths start at the account's home folder; a
  // relative CEDARLOOM_STATE_DIR resolves from the working folder, never inside the home.
  storeDirOf: (home) => join(stateDir(io), `${basename(storeDir({ ...io, projectRoot: home }))}-agent-home`),
  clock: io.clock,
  yes,
  loosen,
});

export type BotsVerb = 'install' | 'snapshot' | 'restore' | 'undo';

/** cedarloom bots install|snapshot|restore|undo <name> [<argument>]: a run on an agent home, applied with --yes. */
export const botsRun = (
  io: Io,
  verb: BotsVerb,
  { args: [name = '', argument = ''], yes, loosen }: { args: readonly string[]; yes: boolean; loosen: boolean },
): Outcome => {
  const request = requestOf(io, name, yes, loosen);
  const outcomes: Record<BotsVerb, () => HomeOutcome> = {
    install: () => installBot({ ...request, from: argument, cwd: io.cwd }),
    snapshot: () => snapshotBot(request),
    restore: () => restoreBot({ ...request, snapshot: argument }),
    undo: () => undoBot({ ...request, run: argument }),
  };
  return outcomeOf(outcomes[verb](), yes);
};

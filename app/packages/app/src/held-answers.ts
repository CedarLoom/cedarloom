import {
  answerId,
  type AnswersGiven,
  classifyShapeRefusal,
  type HeldAnswers,
  type OwnerAnswer,
  type OwnerSteps,
  type Refusal,
} from '@cedarloom/core';
import { gateDecide, type Opened, planAnswer, questionAnswer } from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ERRORS } from './api.ts';
import type { Machine } from './route-context.ts';
import { BODIES, read } from './route-schema.ts';

// How long an answer can be taken back.
const HOLD_MS = 10_000;

interface Held {
  press: number;
  answer: OwnerAnswer;
  state: HeldAnswers['answers'][number]['state'];
  leavesAt: number;
  timer: NodeJS.Timeout | undefined;
  said: string;
  refusal: Refusal | null;
  /** When cedarloom took or refused it, null before. */
  endedAt: number | null;
}

interface Sending {
  /** Runs once a question's or a plan's answer was taken or refused, as either changes the steps. */
  stale: () => void;
  log: (error: unknown) => void;
}

// Each command is bound to what the owner saw: it refuses a gate on another head, a question that is not the open one and
// a plan whose text changed. Not now binds no text: the ticket waits whatever it says.
const sendAnswer = async ({ exec }: Machine, answer: OwnerAnswer, stale: () => void): Promise<Opened<string>> => {
  if (answer.kind === 'gate') {
    const decided = await gateDecide(exec, answer);
    return decided.ok ? { ok: true, value: '' } : decided;
  }
  const said = await (answer.kind === 'plan' ? planAnswer(exec, answer) : questionAnswer(exec, answer));
  stale();
  return said;
};

// Sends answers one command at a time, so a group starts no crowd of processes; `changed` runs as one starts and ends, and
// `closed` says that the server ends, after which none starts.
const sender = (
  machine: Machine,
  { stale, log }: Sending,
  { changed, closed }: { changed: () => void; closed: () => boolean },
): ((held: Held) => Promise<void>) => {
  let last: Promise<void> = Promise.resolve();
  const run = async (held: Held): Promise<void> => {
    if (closed()) return;
    const done = await sendAnswer(machine, held.answer, stale).catch((error: unknown): Opened<string> => {
      log(error);
      return { ok: false, refusal: { code: 'api.internal', params: {} } };
    });
    held.state = done.ok ? 'done' : 'failed';
    held.endedAt = machine.now();
    held.said = done.ok ? done.value : '';
    held.refusal = done.ok ? null : classifyShapeRefusal(done.refusal, machine.version);
    changed();
  };
  return (held) => {
    clearTimeout(held.timer);
    held.state = 'sending';
    changed();
    last = last.then(() => run(held));
    return last;
  };
};

const listOf = (all: ReadonlyMap<string, Held>, now: number): HeldAnswers => ({
  answers: [...all].map(([id, { press, answer, state, leavesAt, said, refusal }]) => ({
    id,
    press,
    answer,
    state,
    leavesInMs: state === 'held' ? Math.max(0, Math.round(leavesAt - now)) : 0,
    said,
    refusal,
  })),
});

const newlyHeld = (answer: OwnerAnswer, { press, leavesAt }: Pick<Held, 'press' | 'leavesAt'>): Held => ({
  press,
  answer,
  state: 'held',
  leavesAt,
  timer: undefined,
  said: '',
  refusal: null,
  endedAt: null,
});

// Whether an answer was taken before `begun` on a plan, a change apart: where no refine run starts, its ticket waits on.
const settledBefore = ({ state, answer, endedAt }: Held, begun: number): boolean =>
  state === 'done' && answer.kind === 'plan' && answer.choice !== 'change' && endedAt !== null && endedAt <= begun;

// Drops the answer to each plan that a read begun after it still lists, and says whether there was one: that ticket waits
// again with the same text, as a released one does, and takes an answer again.
const dropReopened = (all: Map<string, Held>, steps: OwnerSteps['steps'], begun: number): boolean => {
  const ids = steps.flatMap(({ kind, target, textHash }) =>
    kind === 'plan' && textHash !== undefined ? [answerId({ kind, target, head: textHash })] : [],
  );
  const reopened = ids.filter((id) => {
    const held = all.get(id);
    return held !== undefined && settledBefore(held, begun);
  });
  for (const id of reopened) all.delete(id);
  return reopened.length > 0;
};

// The owner's answers since the start, in memory only: what is not sent when the server ends never is, and waits again.
// shortcut: an ended answer stays until the server ends, drop old ones once anything but a person gives answers.
const answersHeld = (machine: Machine, sending: Sending) => {
  const all = new Map<string, Held>();
  let presses = 0;
  let closed = false;
  const changed = (): void => void machine.answered.emit('held');
  const send = sender(machine, sending, { changed, closed: () => closed });
  // The answer as held from now on, in the place of one given before; none where that one is on its way or was taken, so a
  // browser that never heard so can give it again and it still goes out once.
  const hold = (answer: OwnerAnswer): Held[] => {
    const id = answerId(answer);
    const before = all.get(id);
    if (before?.state === 'sending' || before?.state === 'done') return [];
    clearTimeout(before?.timer);
    const held = newlyHeld(answer, { press: presses, leavesAt: machine.now() + HOLD_MS });
    all.set(id, held);
    return [held];
  };
  return {
    list: (): HeldAnswers => listOf(all, machine.now()),
    give: async ({ answers, now }: AnswersGiven): Promise<void> => {
      presses += 1;
      // Only the last answer to one gate or question counts: an earlier one would leave with no way to take it back.
      const last = new Map(answers.map((answer) => [answerId(answer), answer]));
      const given = [...last.values()].flatMap(hold);
      if (now) await Promise.all(given.map(send));
      else if (!closed) for (const held of given) held.timer = setTimeout(() => void send(held), HOLD_MS);
      changed();
    },
    sendNow: async (ids: readonly string[]): Promise<void> => {
      const held = ids.flatMap((id) => all.get(id) ?? []).filter(({ state }) => state === 'held');
      await Promise.all(held.map(send));
    },
    // A refused one leaves the list too: the owner has read why.
    takeBack: (ids: readonly string[]): void => {
      for (const id of ids) {
        const held = all.get(id);
        if (held?.state !== 'held' && held?.state !== 'failed') continue;
        clearTimeout(held.timer);
        all.delete(id);
      }
      changed();
    },
    waiting: (steps: OwnerSteps['steps'], begun: number): void => {
      if (dropReopened(all, steps, begun)) changed();
    },
    close: (): void => {
      closed = true;
      for (const { timer } of all.values()) clearTimeout(timer);
    },
  };
};

/**
 * GET /api/held: the owner's answers since the app started. POST /api/held gives answers, each held for 10 seconds and then
 * sent, also with no page open, or sent at once with `now`; POST /api/held/take-back drops held ones, and POST
 * /api/held/send sends them now. Each answers the list after it. Returns what takes the steps each read of them gave, and
 * when it began.
 */
export const heldAnswerRoutes = (
  app: FastifyInstance,
  machine: Machine,
  sending: Sending,
): ((steps: OwnerSteps['steps'], begun: number) => void) => {
  const held = answersHeld(machine, sending);
  // Before the server waits for its open requests, so no answer leaves while it ends.
  app.addHook('preClose', async () => held.close());
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const response = { 200: BODIES.heldAnswers, ...ERRORS };
  routes.get('/api/held', read(BODIES.heldAnswers), async () => held.list());
  routes.post('/api/held', { schema: { body: BODIES.answersGiven, response } }, async ({ body }) => {
    await held.give(body);
    return held.list();
  });
  const picked = { schema: { body: BODIES.answerIds, response } };
  routes.post('/api/held/take-back', picked, async ({ body }) => {
    held.takeBack(body.ids);
    return held.list();
  });
  routes.post('/api/held/send', picked, async ({ body }) => {
    await held.sendNow(body.ids);
    return held.list();
  });
  return held.waiting;
};

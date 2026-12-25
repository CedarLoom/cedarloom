// Usage-based model and account pick per risk level (docs/plugins/index.md#model-map): each job picks the candidate and account
// with the most remaining quota per hour until reset among the models its risk level lists. A limited candidate is skipped, a level
// never uses a model only a lower level lists, and a full Fable bucket follows models.fableFallback (wait by default, else a model
// allowed for that level). Antigravity's model families (Gemini Models, Claude and GPT models) are tracked as separate buckets.
import type { Account, Lines, Window } from '@cedarloom/hosts/agent/contract';
import { FABLE } from '@cedarloom/hosts/claude';
import { type Agent, HOSTS } from '@cedarloom/hosts/registry';
import type { Pick } from '@cedarloom/contracts/accounts';
import { rankOf, RISKS, type Risk } from '@cedarloom/shared/ranks';
import { byLine, LOOK_AHEAD_MS, reachable, type Candidate, type Usage } from './account-usage.mts';

const LOGIN = ['relogin_required', 'no_credentials'];

export type FableFallback = 'wait' | (Candidate & { effort?: string | undefined });

type PickedCandidate<C extends Candidate> = {
  candidate: C;
  pace: number | null;
  fiveRoom: number;
  account: Pick | null;
  bucketKey: string;
};

export type ModelPickResult<C extends Candidate> = {
  picked: PickedCandidate<C> | null;
  ordered: PickedCandidate<C>[];
  skipped: { candidate: C; reason: string }[];
};

export const sameModel = (a: Candidate, b: Candidate) => a.agent === b.agent && a.model.toLowerCase() === b.model.toLowerCase();
// Whether no account is reachable as one is held at its limit (heldBy), which says more than a reading that does not count.
const allHeld = (accounts: Account[]) => !reachable(accounts).length && accounts.some((a) => a.held);
const effectivePct = (w: Window, now: number) => (w.resetsAt !== null && w.resetsAt <= now ? 0 : w.pct);

// Quota bucket key for a candidate: models with their own window (Antigravity families, Claude scoped buckets such as fable) get
// their own bucket so starts on one family do not penalize another on the same agent.
export function bucketKeyOf(usage: Usage, c: Candidate): string {
  const key = c.model.toLowerCase();
  if (usage.state === 'on') {
    const reading = usage.agents.find((h) => h.agent === c.agent);
    if (reading?.state === 'read' && reading.accounts.some((a) => a.models[key])) return `${c.agent}:${key}`;
  }
  return HOSTS[c.agent].quota === 'model' ? `${c.agent}:${key}` : c.agent;
}

// Whether candidate appears in a lower risk level than risk and in neither risk nor any higher level.
export function onlyInLowerLevel(levels: Partial<Record<Risk, Candidate[]>>, risk: Risk, candidate: Candidate): boolean {
  const idx = rankOf(risk, RISKS);
  if (idx <= 0) return false;
  const lower = RISKS.slice(0, idx).flatMap((r) => levels[r] ?? []);
  const atOrAbove = RISKS.slice(idx).flatMap((r) => levels[r] ?? []);
  return lower.some((c) => sameModel(c, candidate)) && !atOrAbove.some((c) => sameModel(c, candidate));
}

type ScoredAccount = { account: Account; pace: number; fiveRoom: number };

// Scores one reachable account for candidate at now under lines; null when any agent or model window is at its limit.
// Exhausted windows (effective pct >= 100) are always refused, even when they reset within LOOK_AHEAD_MS.
function scoreAccount(a: Account, c: Candidate, lines: Lines, now: number, allowLookAhead: boolean): ScoredAccount | null {
  const l = a.lines ?? lines;
  const own = byLine(a), m = byLine(a.models[c.model.toLowerCase()]);
  // The windows under the 5-hour line and those under the weekly line.
  const fives = [...own.short, ...m.short], sevens = [...own.long, ...m.long];
  if (!fives.length && !sevens.length) return null;
  for (const w of fives) {
    const pct = effectivePct(w, now);
    if (pct >= 100) return null;
    const resetsSoon = allowLookAhead && w.resetsAt !== null && w.resetsAt <= now + LOOK_AHEAD_MS;
    if (pct >= l.fiveHour && !resetsSoon) return null;
  }
  for (const w of sevens) {
    if (effectivePct(w, now) >= l.weekly) return null;
  }
  const fiveRoom = fives.length ? Math.min(...fives.map((w) => Math.max(0, l.fiveHour - effectivePct(w, now)))) : l.fiveHour;
  if (sevens.length) {
    const tighter = sevens.reduce((x, y) => (effectivePct(y, now) > effectivePct(x, now) ? y : x));
    const room = Math.max(0, l.weekly - effectivePct(tighter, now));
    const hours = tighter.resetsAt !== null && tighter.resetsAt > now ? Math.max(1, (tighter.resetsAt - now) / 3_600_000) : tighter.minutes / 60;
    return { account: a, pace: room / hours, fiveRoom };
  }
  const tighter = fives.reduce((x, y) => (effectivePct(y, now) > effectivePct(x, now) ? y : x));
  const room = Math.max(0, l.fiveHour - effectivePct(tighter, now));
  const hours = tighter.resetsAt !== null && tighter.resetsAt > now ? Math.max(1, (tighter.resetsAt - now) / 3_600_000) : tighter.minutes / 60;
  return { account: a, pace: room / hours, fiveRoom };
}

// Whether every reachable Claude account's Fable bucket is at its limit, every account is held at its limit, or claude:fable is paused.
export function isFableFull(usage: Usage, lines: Partial<Record<Agent, Lines>>, paused: Record<string, number>, now: number): boolean {
  if ((paused[`${FABLE.agent}:${FABLE.model}`] ?? 0) > now) return true;
  if (usage.state !== 'on') return false;
  const reading = usage.agents.find((h) => h.agent === FABLE.agent);
  if (!reading || reading.state !== 'read') return false;
  // A read agent is paused while no start can run on its accounts (heldBy).
  if ((paused[FABLE.agent] ?? 0) > now || allHeld(reading.accounts)) return true;
  const reach = reachable(reading.accounts);
  if (!reach.length || !reach.some((a) => a.models[FABLE.model])) return false;
  const fableLines = lines[FABLE.agent] ?? { fiveHour: 90, weekly: 95 };
  return !reach.some((a) => scoreAccount(a, FABLE, fableLines, now, true) !== null);
}

// Picks the candidate and account with the most remaining quota per hour until reset for risk, strictly within levels[risk].
export function pickModel<C extends Candidate>({
  risk,
  levels,
  usage,
  lines,
  paused = {},
  fableFallback = 'wait',
  started = {},
  runningByAccount = {},
  now,
}: {
  risk: Risk;
  levels: Partial<Record<Risk, C[]>>;
  usage: Usage;
  lines: Partial<Record<Agent, Lines>>;
  paused?: Record<string, number>;
  fableFallback?: FableFallback;
  started?: Record<string, number>;
  runningByAccount?: Partial<Record<Agent, Record<string, number>>>;
  now: number;
}): ModelPickResult<C> {
  const base = [...(levels[risk] ?? [])];
  const pool: C[] = [...base];
  const hasFable = base.some((c) => sameModel(c, FABLE));
  if (hasFable && isFableFull(usage, lines, paused, now) && fableFallback !== 'wait') {
    if (!onlyInLowerLevel(levels, risk, fableFallback) && !pool.some((c) => sameModel(c, fableFallback))) {
      pool.push(fableFallback as C);
    }
  }
  const skipped: { candidate: C; reason: string }[] = [];
  const entries: (PickedCandidate<C> & { index: number })[] = [];

  for (const [index, c] of pool.entries()) {
    const modelKey = `${c.agent}:${c.model.toLowerCase()}`;
    const bucketKey = bucketKeyOf(usage, c);
    if ((paused[c.agent] ?? 0) > now || (paused[modelKey] ?? 0) > now) {
      skipped.push({ candidate: c, reason: `${c.agent} ${c.model} paused at usage limit` });
      continue;
    }
    if (usage.state !== 'on') {
      entries.push({ candidate: c, pace: null, fiveRoom: 0, account: null, bucketKey, index });
      continue;
    }
    const reading = usage.agents.find((h) => h.agent === c.agent);
    if (reading?.state === 'unknown' && reading.hold) {
      skipped.push({ candidate: c, reason: `${c.agent} usage lines unknown (${reading.why})` });
      continue;
    }
    if (!reading || reading.state === 'unknown') {
      entries.push({ candidate: c, pace: null, fiveRoom: 0, account: null, bucketKey, index });
      continue;
    }
    const active = reading.accounts.find((a) => a.active);
    if (active && LOGIN.includes(active.status)) {
      skipped.push({ candidate: c, reason: `${c.agent} account ${active.id} needs login (${active.status})` });
      continue;
    }
    if (allHeld(reading.accounts)) {
      skipped.push({ candidate: c, reason: `${c.agent} ${c.model} at its usage limit on every account` });
      continue;
    }
    const reach = reachable(reading.accounts);
    if (!reach.length) {
      entries.push({ candidate: c, pace: null, fiveRoom: 0, account: null, bucketKey, index });
      continue;
    }
    const agentLines = lines[c.agent] ?? { fiveHour: 90, weekly: 95 };
    const strict = reach.flatMap((a) => { const s = scoreAccount(a, c, agentLines, now, false); return s ? [s] : []; });
    const scored = strict.length ? strict : reach.flatMap((a) => { const s = scoreAccount(a, c, agentLines, now, true); return s ? [s] : []; });
    if (!scored.length) {
      skipped.push({ candidate: c, reason: `${c.agent} ${c.model} at its usage limit on every account` });
      continue;
    }
    const running = runningByAccount[c.agent] ?? {};
    const rankedAccounts = scored.map((s) => {
      const busy = Math.max(0, running[s.account.id] ?? 0);
      return { ...s, effectivePace: s.pace / (1 + busy), slot: /^\d+$/.test(s.account.id) ? Number(s.account.id) : Number.MAX_SAFE_INTEGER };
    }).sort((x, y) => (y.effectivePace - x.effectivePace) || (y.fiveRoom - x.fiveRoom) || (x.slot - y.slot));
    const best = rankedAccounts[0]!;
    const totalPace = rankedAccounts.reduce((sum, x) => sum + x.effectivePace, 0) / (1 + (started[bucketKey] ?? 0));
    entries.push({
      candidate: c,
      pace: totalPace,
      fiveRoom: best.fiveRoom,
      account: { id: best.account.id, active: best.account.active },
      bucketKey,
      index,
    });
  }

  const known = entries.filter((e) => e.pace !== null).sort((x, y) => ((y.pace as number) - (x.pace as number)) || (y.fiveRoom - x.fiveRoom) || (x.index - y.index));
  const ordered = entries.map((e) => (e.pace === null ? e : known.shift()!)).map(({ candidate, pace, fiveRoom, account, bucketKey }) => ({ candidate, pace, fiveRoom, account, bucketKey }));
  return { picked: ordered[0] ?? null, ordered, skipped };
}

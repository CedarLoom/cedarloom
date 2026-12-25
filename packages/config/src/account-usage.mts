// What the accounts' usage allows (capacity.mts): takes each agent's reading of packages/providers/src/accounts/run.mts, keeps paired readings per agent in
// usage-samples.json to measure how many points one worker burns per hour, and gives the usage terms of the host limit for one
// candidate of the run's role.
import { AGENTS, type Agent } from '@cedarloom/hosts/registry';
import { type Account, type AgentUsage, type Lines, type TimedWindow, type Window, type Windows } from '@cedarloom/hosts/agent/contract';

// A worker started now must be able to finish within this look-ahead; a reading older than STALE_S does not count.
export const LOOK_AHEAD_MS = 2 * 3_600_000;
const STALE_S = 15 * 60;
// The least time between two kept readings of an agent.
export const PAIR_MIN_MS = 10 * 60_000;
const BURN_KEPT = 200, BURN_MIN = 5, PAIR_MAX_MS = 60 * 60_000;
const DAY_MIN = 24 * 60;
const LOGIN = ['relogin_required', 'no_credentials'];

// A model on an agent, as a role's candidate names it.
export type Candidate = { agent: Agent; model: string };
export type Usage = { state: 'off'; why: string } | { state: 'on'; agents: AgentUsage[] };
export type Snapshot = { at: number; working: number; accounts: Record<string, { p5: number; r5: number | null; p7: number; r7: number | null }> };
export type BurnSample = { at: number; workerHours: number; points5: number; points7: number };
export type AgentSamples = { reading: Snapshot | null; samples: BurnSample[] };
export type UsageSamples = Partial<Record<Agent, AgentSamples>>;
export type Burn = { b5: number | null; b7: number | null };
export type UsageTerm = { value: number; by: 'usage-5h' | 'usage-7d' | 'usage-window' | 'model-window' | 'account' | 'usage-lines'; reason: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const percent = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;
const clock = (ms: number) => `${new Date(ms).toISOString().slice(11, 16)}Z`;
const pct = (w: Window | null) => (w ? `${Math.round(w.pct)}` : '-');

// The accounts whose reading counts: status ok and read at most STALE_S ago.
export const counted = (accounts: Account[]) => accounts.filter((a) => a.status === 'ok' && a.age <= STALE_S);
// The accounts a start can reach: the signed-in one, or one the switcher has enabled, but none held at its limit.
export const reachable = (accounts: Account[]) => counted(accounts).filter((a) => !a.held && (a.active || !a.disabled));
// The windows by the line that holds them: those shorter than a day the 5-hour line (short), the longer ones the weekly line (long).
export function byLine(w: Windows | undefined): { short: TimedWindow[]; long: TimedWindow[] } {
  const all = [...(w?.five ? [{ ...w.five, minutes: 300 }] : []), ...(w?.seven ? [{ ...w.seven, minutes: 10_080 }] : []), ...(w?.others ?? [])];
  return { short: all.filter((x) => x.minutes < DAY_MIN), long: all.filter((x) => x.minutes >= DAY_MIN) };
}
const every = (w: Windows | undefined) => { const { short, long } = byLine(w); return [...short, ...long]; };
// The length of a window as a line names it: 30d, 5h or 90m.
export const lengthOf = (minutes: number) => (minutes % DAY_MIN === 0 ? `${minutes / DAY_MIN}d` : minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`);
const windowed = (accounts: Account[]) => accounts.flatMap((a) => (a.five && a.seven ? [{ a, five: a.five, seven: a.seven }] : []));

// This precheck's reading of one agent for its burn, by account id; null unless the active account, which the workers burn, counts
// with both agent windows. It keeps the disabled accounts: a switcher may switch away from one between two readings, and its points then still count.
export function snapshotOf(usage: AgentUsage, working: number, at: number): Snapshot | null {
  const pool = usage.state === 'read' ? windowed(counted(usage.accounts)) : [];
  return pool.some(({ a }) => a.active) ? { at, working, accounts: Object.fromEntries(pool.map(({ a, five, seven }) => [a.id, { p5: five.pct, r5: five.resetsAt, p7: seven.pct, r7: seven.resetsAt }])) } : null;
}

// usage-samples.json, per agent; a missing, empty or corrupt file gives null, so every burn is unknown.
export function parseUsageSamples(text: string | null): UsageSamples | null {
  let doc: unknown;
  try { doc = JSON.parse(text ?? ''); } catch { return null; }
  if (!isObject(doc)) return null;
  const reset = (v: unknown) => v === null || whole(v);
  const valid = (h: unknown) => {
    if (!isObject(h) || !Array.isArray(h['samples'])) return false;
    const { reading, samples } = h;
    return (reading === null || (isObject(reading) && whole(reading['at']) && whole(reading['working']) && isObject(reading['accounts'])
      && Object.entries(reading['accounts']).every(([id, a]) => id && isObject(a) && percent(a['p5']) && percent(a['p7']) && reset(a['r5']) && reset(a['r7']))))
      && samples.every((s: unknown) => isObject(s) && whole(s['at']) && [s['workerHours'], s['points5'], s['points7']].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0));
  };
  return Object.entries(doc).every(([agent, h]) => (AGENTS as readonly string[]).includes(agent) && valid(h)) ? doc : null;
}

// One agent's burn samples after this precheck's reading: a kept reading 10 to 60 minutes old with workers at both ends pairs with it into one sample, summed over the accounts, so a switch between readings changes nothing. A window whose reset time moved on reset in between: its points before the reset are unknown, so that pair gives no sample. A reading may be older than the reset time it names, so the clock does not tell a reset. A younger reading stays for a later pair.
export function nextUsageSamples(kept: AgentSamples, now: Snapshot): AgentSamples {
  const old = kept.reading;
  if (old && now.at - old.at < PAIR_MIN_MS) return kept;
  if (!old || now.at - old.at > PAIR_MAX_MS || old.working < 1 || now.working < 1) return { reading: now, samples: kept.samples };
  const moved = (was: number | null, is: number | null) => was !== null && is !== null && is - was > PAIR_MAX_MS;
  const pairs = Object.entries(now.accounts).flatMap(([id, a]) => (old.accounts[id] ? [[old.accounts[id], a] as const] : []));
  if (pairs.some(([b, a]) => moved(b.r5, a.r5) || moved(b.r7, a.r7))) return { reading: now, samples: kept.samples };
  let points5 = 0, points7 = 0;
  for (const [b, a] of pairs) {
    points5 += Math.max(0, a.p5 - b.p5);
    points7 += Math.max(0, a.p7 - b.p7);
  }
  const workerHours = ((old.working + now.working) / 2) * ((now.at - old.at) / 3_600_000);
  return { reading: now, samples: [...kept.samples, { at: now.at, workerHours, points5, points7 }].slice(-BURN_KEPT) };
}

// Percentage points of each window one worker uses per hour: a ratio of sums over the kept samples, unknown below BURN_MIN samples or without points.
export function burn(samples: BurnSample[]): Burn {
  if (samples.length < BURN_MIN) return { b5: null, b7: null };
  const hours = samples.reduce((s, x) => s + x.workerHours, 0);
  const rate = (points: number) => (hours > 0 && points > 0 ? points / hours : null);
  return { b5: rate(samples.reduce((s, x) => s + x.points5, 0)), b7: rate(samples.reduce((s, x) => s + x.points7, 0)) };
}

// A start's room on candidate in percent: the signed-in account's share left in the tighter of its agent windows and the candidate
// model's windows (Antigravity's model group); null while the agent's reading or that account's is unknown.
export function roomOf(usage: Usage, { agent, model }: Candidate): number | null {
  const reading = usage.state === 'on' ? usage.agents.find((h) => h.agent === agent) : undefined;
  const a = reading?.state === 'read' ? counted(reading.accounts).find((x) => x.active) : undefined;
  const used = [...every(a), ...every(a?.models[model.toLowerCase()])].map((w) => w.pct);
  return used.length ? 100 - Math.max(...used) : null;
}

// A candidate's urgency at now, in points per hour: the room that would reset unused soonest. Over the accounts a start can reach on
// its agent (reachable), each one's room left in the tightest of its windows of a day or longer and the candidate model's (an Antigravity model group)
// over the hours to that window's reset, at least one, summed, so an agent with several accounts counts each one's. 0 where the
// signed-in account's room (roomOf) is used up; null while that room, or every such reset, is unknown. The usage lines are the usage
// terms' (usageTerms): a start passes over a candidate at its 5-hour line.
export function urgencyOf(usage: Usage, c: Candidate, now: number): number | null {
  const room = roomOf(usage, c);
  if (room === null || room <= 0) return room;
  const reading = usage.state === 'on' ? usage.agents.find((h) => h.agent === c.agent) : undefined;
  const per = (reading?.state === 'read' ? reachable(reading.accounts) : []).flatMap((a) => {
    const w = [...byLine(a).long, ...byLine(a.models[c.model.toLowerCase()]).long].reduce<Window | null>((x, y) => (!x || y.pct > x.pct ? y : x), null);
    return w && w.resetsAt !== null ? [Math.max(0, 100 - w.pct) / Math.max(1, (w.resetsAt - now) / 3_600_000)] : [];
  });
  return per.length ? per.reduce((sum, x) => sum + x, 0) : null;
}

// The order a start tries its candidates in. Critical work takes the first candidate first, then the others the watcher kept for it
// (those the bench shows within its margin) in the order below, and a strict list keeps its order. A grade's candidates (graded) go
// by urgency (urgencyOf), most first, divided by one plus the starts of this poll on their agent (started), ties in their order, so the
// room that resets soonest is used first. A candidate of unknown urgency keeps its place.
// shortcut: a start lowers its agent's rank for its own poll only, so a later poll whose reading does not show the start's use yet can
// send the next start to the same agent; charge each running worker its measured burn once every agent has one.
export function routed<C extends Candidate>(candidates: C[], { graded, critical, usage, started, now }: { graded: boolean; critical: boolean; usage: Usage; started: Partial<Record<Agent, number>>; now: number }): C[] {
  if (critical) return [...candidates.slice(0, 1), ...routed(candidates.slice(1), { graded, critical: false, usage, started, now })];
  if (!graded) return candidates;
  const room = new Map(candidates.map((c) => { const u = urgencyOf(usage, c, now); return [c, u === null ? null : u / (1 + (started[c.agent] ?? 0))]; }));
  const known = candidates.filter((c) => room.get(c) !== null).sort((x, y) => (room.get(y) as number) - (room.get(x) as number));
  return candidates.map((c) => (room.get(c) === null ? c : (known.shift() as C)));
}

// The candidates of order whose agent is not at its usage limit at now; paused: each agent's reset time (ms) (heldBy). Critical work
// without a candidate within the bench margin keeps its first alone, so it waits for that agent's reset.
export const unpaused = <C extends Candidate>(order: C[], paused: Partial<Record<Agent, number>>, now: number) => order.filter((c) => !((paused[c.agent] ?? 0) > now));

// An account as a line names it: its number, where its reader numbers them, else its place in accounts, since another reader's id can name a
// person; null for another id that accounts lacks.
export const accountName = (accounts: Account[], id: string) => {
  const place = accounts.findIndex((a) => a.id === id) + 1;
  return /^\d+$/.test(id) ? id : place ? `${place}` : null;
};

// usage with the other accounts of the agents whose provider picks none (picksNone) switched off, as a start there runs on the signed-in
// account alone: room on another one lets no start through. The burn samples still count them.
export const signedInOnly = (usage: Usage, picksNone: (agent: Agent) => boolean): Usage => (usage.state === 'off' ? usage : { state: 'on', agents: usage.agents.map((h) => (h.state === 'read' && picksNone(h.agent) ? { ...h, accounts: h.accounts.map((a) => (a.active ? a : { ...a, disabled: true })) } : h)) });

// Whether a hold until (ms) on the signed-in account a is not of the login a reads now, as after a sign-in to another account of the same
// id or a plan upgrade: every window of a, its models' too, has room and none resets within 5 minutes of until. A hold of an hour or less,
// as one set without a known reset, runs out by itself.
function outdated(a: Account, until: number, now: number): boolean {
  const own = every(a), models = Object.values(a.models).map(every);
  const all = [...own, ...models.flat()];
  return until - now > UNREAD_PAUSE && counted([a]).length > 0 && all.length > 0 && models.every((w) => w.length > 0)
    && all.every((w) => w.pct < 100 && (w.resetsAt === null || Math.abs(w.resetsAt - until) > 5 * 60_000));
}

// limits.json applied to usage at now (limits: each key's reset time, ms). An account held at its limit (key agent@id) counts as
// switched off in its agent's reading, so a start picks another account, and the burn samples still count it. A start that cannot
// pick its account (no --account, a sandbox, a leftover run) runs on the signed-in one, so its agent pauses while that account
// is held, until its reset; a start that picks its account (picks, of its agent) passes over the held signed-in one as another account
// (held), so only starts that cannot pick wait for it. The agent also pauses, until the earliest held reset, once no reachable account is left, and until the latest
// while its reading is not read. held names the accounts it waits on. A key of a whole agent, written when the account was
// unknown, pauses it while its reading is not read; a read reading decides alone and settles that key, for the caller to drop, so a
// later failed reading does not hold the agent again; so is a key of the signed-in account that its reading outdates. Any other key (agent:model) passes as it is.
export function heldBy(usage: Usage, limits: Record<string, number>, now: number, picks: (agent: Agent) => boolean): { usage: Usage; paused: Record<string, number>; held: Partial<Record<Agent, string[]>>; settled: string[] } {
  const read = new Map(usage.state === 'on' ? usage.agents.flatMap((h) => (h.state === 'read' ? [[h.agent as string, h.accounts] as const] : [])) : []);
  const paused: Record<string, number> = {};
  const settled: string[] = [];
  const holds = new Map<Agent, Map<string, number>>();
  for (const [k, t] of Object.entries(limits)) {
    const at = k.indexOf('@');
    if (at < 0) { if (!read.has(k)) paused[k] = Math.max(paused[k] ?? 0, t); else settled.push(k); continue; }
    const agent = k.slice(0, at) as Agent;
    const id = k.slice(at + 1);
    if (read.get(agent)?.some((a) => a.active && a.id === id && outdated(a, t, now))) { settled.push(k); continue; }
    if (t > now) holds.set(agent, (holds.get(agent) ?? new Map()).set(id, t));
  }
  const held: Partial<Record<Agent, string[]>> = {};
  const marked = new Map<Agent, Account[]>();
  const pause = (agent: Agent, until: number, ids: string[], accounts: Account[]) => {
    paused[agent] = Math.max(paused[agent] ?? 0, until);
    held[agent] = ids.flatMap((id) => accountName(accounts, id) ?? []);
  };
  for (const [agent, ids] of holds) {
    const accounts = read.get(agent);
    if (!accounts) { pause(agent, Math.max(...ids.values()), [...ids.keys()], []); continue; }
    const lift = picks(agent);
    const next = accounts.map((a) => (!ids.has(a.id) ? a : !a.active ? { ...a, disabled: true } : lift ? { ...a, held: true as const } : a));
    marked.set(agent, next);
    const signedIn = accounts.find((a) => a.active && ids.has(a.id));
    const out = accounts.filter((a) => ids.has(a.id));
    if (signedIn && !lift) pause(agent, ids.get(signedIn.id) as number, [signedIn.id], accounts);
    else if (out.length && !reachable(next).length) pause(agent, Math.min(...out.map((a) => ids.get(a.id) as number)), out.map((a) => a.id), accounts);
  }
  if (usage.state === 'off') return { usage, paused, held, settled };
  return { usage: { state: 'on', agents: usage.agents.map((h) => (h.state === 'read' && marked.has(h.agent) ? { ...h, accounts: marked.get(h.agent) as Account[] } : h)) }, paused, held, settled };
}

// When agent has room again after a run stopped at its usage limit (ms): the reset its run output named (said), also one already past,
// else the latest reset of the run's account's windows (id, else the signed-in account's) that its reading shows used up, else UNREAD_PAUSE from now.
const UNREAD_PAUSE = 60 * 60_000;
export function resetOf(said: number | null, usage: Usage, agent: Agent, now: number, id?: string): number {
  if (said !== null) return said;
  const reading = usage.state === 'on' ? usage.agents.find((h) => h.agent === agent) : undefined;
  const a = reading?.state === 'read' ? counted(reading.accounts).find((x) => (id === undefined ? x.active : x.id === id)) : undefined;
  const resets = [a, ...Object.values(a?.models ?? {})].flatMap(every)
    .flatMap((w) => (w.pct >= 100 && w.resetsAt !== null && w.resetsAt > now ? [w.resetsAt] : []));
  return resets.length ? Math.max(...resets) : now + UNREAD_PAUSE;
}

// Each agent's reading for the report: its reader, each account's 5-hour and 7-day percentages, those of its other windows by their length and the session folders it skipped.
export function usageNumbers(usage: Usage): string[] {
  if (usage.state === 'off') return [`usage: off (${usage.why})`];
  // An account without agent windows (Antigravity) shows each distinct model window instead.
  const others = (a: Account) => (a.others ?? []).map((w) => `${lengthOf(w.minutes)} ${pct(w)}%`);
  const own = (a: Account) => [...(a.five || a.seven ? [`${pct(a.five)}/${pct(a.seven)}%`] : []), ...others(a)].join(' ');
  const windows = (a: Account) => (own(a) || `models ${[...new Set(Object.values(a.models).map((w) => `${pct(w.five)}/${pct(w.seven)}%`))].join(' ') || 'none'}`);
  return usage.agents.map((h) => `${h.agent} usage by ${h.reader}: ${h.state === 'unknown' ? `unknown (${h.why})` : h.accounts.map((a) => `${a.active ? '*' : ''}${a.id} ${a.status === 'ok' ? `${windows(a)}${a.age > STALE_S ? ' stale' : ''}${a.disabled ? ' off' : ''}` : a.status}`).join(', ') || 'no accounts'}${h.skipped ? ` (session folders not read: ${h.skipped.join('; ')})` : ''}`);
}

// An account as its number, as `cedarloom doctor` gives it, else as its place in the reading, since another reader's id can name a person.
const numbered = (id: string, i: number) => (/^\d+$/.test(id) ? Number(id) : i + 1);
// A kept reading of an agent as the watcher's 24-hour history holds it (usage.jsonl): each account's 5-hour use in percent.
export type PastUsage = { agent: Agent; at: string; fiveHour: { account: number; pct: number }[] };
export const pastUsage = (agent: Agent, reading: Snapshot): PastUsage => ({ agent, at: new Date(reading.at).toISOString(), fiveHour: Object.entries(reading.accounts).map(([id, a], i) => ({ account: numbered(id, i), pct: a.p5 })) });

// The usage terms of the host limit for a start on candidate, each a total of workers, and the numbers of the report, among them a note when its agent's usage is unknown, which leaves the start to the other terms; a reader whose lines are unreadable (hold) holds the start instead. Each account is used up to its own lines where the reader gives them, else up to lines[agent], the user config's, and the week is not paced. The candidate's agent has room on any reachable account under both lines with the look-ahead; where the reading has a window for its model, that window must be under its lines on some reachable account. A window of another length only gates: no room is measured on it, so an account with such a window alone sets no number of workers while it is under its line, and once every account with windows is at a line the agent takes no start. Each room is clamped at 0 per account, since a switcher leaves an account past its line.
export function usageTerms(usage: Usage, rate: Burn, candidate: Candidate | null, now: number, lines: Record<Agent, Lines>): { terms: UsageTerm[]; numbers: string[] } {
  if (usage.state === 'off' || candidate === null) return { terms: [], numbers: [] };
  const { agent, model } = candidate;
  const reading = usage.agents.find((h) => h.agent === agent);
  if (reading?.state === 'unknown' && reading.hold) return { terms: [{ value: 0, by: 'usage-lines', reason: `${agent} usage lines unknown (${reading.reader}: ${reading.why})` }], numbers: [] };
  if (!reading || reading.state === 'unknown') return { terms: [], numbers: [`${agent} usage unknown${reading ? ` (${reading.reader}: ${reading.why})` : ''}`] };
  const active = reading.accounts.find((a) => a.active);
  if (active && LOGIN.includes(active.status)) return { terms: [{ value: 0, by: 'account', reason: `${agent} account ${active.id} needs a login (${active.status})` }], numbers: [] };
  const reach = reachable(reading.accounts);
  if (!reach.length) return { terms: [], numbers: [`${agent} usage unknown (${reading.reader}: no account read ok within ${STALE_S / 60} min)`] };
  const until = now + LOOK_AHEAD_MS, hours = LOOK_AHEAD_MS / 3_600_000;
  // A 5-hour window that resets within the look-ahead counts as unused.
  const resets5 = (five: Window) => five.resetsAt !== null && five.resetsAt <= until;
  const of = (a: Account) => a.lines ?? lines[agent];
  const under = (w: Windows, l: Lines) => { const { short, long } = byLine(w); return short.every((x) => x.pct < l.fiveHour || resets5(x)) && long.every((x) => x.pct < l.weekly); };
  const terms: UsageTerm[] = [];
  const owned = reach.filter((a) => every(a).length);
  // An account without both agent windows has room no number tells, so while one is under its lines the others set none either.
  const open = owned.some((a) => !(a.five && a.seven) && under(a, of(a)));
  const pool = open ? [] : windowed(reach).filter(({ a }) => under({ five: null, seven: null, others: a.others ?? [] }, of(a)));
  let room = '';
  if (pool.length) {
    // An account at its 7-day line adds no 5-hour room, and one at its 5-hour line until after the look-ahead adds no 7-day room.
    const room5 = pool.filter(({ a, seven }) => seven.pct < of(a).weekly).reduce((s, { a, five }) => s + Math.max(0, of(a).fiveHour - (resets5(five) ? 0 : five.pct)), 0);
    const room7 = pool.filter(({ a, five }) => five.pct < of(a).fiveHour || resets5(five)).reduce((s, { a, seven }) => s + Math.max(0, of(a).weekly - seven.pct), 0);
    room = `, ${agent} 5-hour room ${room5.toFixed(0)}, 7-day room ${room7.toFixed(0)}`;
    const earliest = (w: 'five' | 'seven') => {
      const resets = pool.map((p) => p[w].resetsAt).filter((t): t is number => t !== null);
      return resets.length ? `, earliest reset ${clock(Math.max(now, Math.min(...resets)))}` : '';
    };
    // The 7-day terms come first, so an account at its 7-day line, which also leaves no 5-hour room, names the week. 7-day room left only on accounts at their 5-hour line leaves no 5-hour room either, so the 5-hour term names it. A window whose burn is unknown only gates. A reading may be older than the reset it names, so the time is at least now.
    if (pool.every(({ a, seven }) => seven.pct >= of(a).weekly)) terms.push({ value: 0, by: 'usage-7d', reason: `every ${agent} account at its 7-day line${earliest('seven')}` });
    else if (room7 > 0 && rate.b7 !== null) terms.push({ value: Math.floor(room7 / (rate.b7 * hours)), by: 'usage-7d', reason: `${agent} 7-day room ${room7.toFixed(0)} points at ${rate.b7.toFixed(1)} per worker-hour` });
    if (room5 <= 0) terms.push({ value: 0, by: 'usage-5h', reason: `every ${agent} account at its 5-hour line${earliest('five')}` });
    else if (rate.b5 !== null) terms.push({ value: Math.floor(room5 / (rate.b5 * hours)), by: 'usage-5h', reason: `${agent} 5-hour room ${room5.toFixed(0)} points at ${rate.b5.toFixed(1)} per worker-hour` });
  }
  if (owned.length && !owned.some((a) => under(a, of(a))) && !terms.some((t) => t.value === 0)) terms.push({ value: 0, by: 'usage-window', reason: `every ${agent} account at the line of a usage window` });
  // Where the reading has the model's window, one account must have room for the start: its agent windows under the lines, and its model window, where it has one, too.
  const key = model.toLowerCase();
  const fits = (a: Account) => under(a, of(a)) && (!a.models[key] || under(a.models[key], of(a)));
  if (reach.some((a) => a.models[key]) && !reach.some(fits)) terms.push({ value: 0, by: 'model-window', reason: `the ${model} window is at its line on every ${agent} account with room` });
  const shown = (b: number | null) => (b === null ? 'unknown' : b.toFixed(1));
  return { terms, numbers: pool.length ? [`${agent} burn ${shown(rate.b5)}/${shown(rate.b7)} per worker-hour${room}`] : [] };
}

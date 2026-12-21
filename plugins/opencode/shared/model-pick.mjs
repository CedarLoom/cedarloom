import { RISKS } from "../core/flow.mjs";
import { counted, LOOK_AHEAD_MS } from "./account-usage.mjs";
const WEEK_HOURS = 7 * 24;
const FIVE_HOURS = 5;
const FABLE_BUCKET = "fable";
const LOGIN = ["relogin_required", "no_credentials"];
const sameModel = (a, b) => a.agent === b.agent && a.model.toLowerCase() === b.model.toLowerCase();
const reachable = (accounts) => counted(accounts).filter((a) => a.active || !a.disabled);
const effectivePct = (w, now) => w.resetsAt !== null && w.resetsAt <= now ? 0 : w.pct;
function bucketKeyOf(usage, c) {
  const key = c.model.toLowerCase();
  if (usage.state === "on") {
    const reading = usage.agents.find((h) => h.agent === c.agent);
    if (reading?.state === "read" && reading.accounts.some((a) => a.models[key])) return `${c.agent}:${key}`;
  }
  return c.agent === "antigravity" ? `${c.agent}:${key}` : c.agent;
}
function onlyInLowerLevel(levels, risk, candidate) {
  const idx = RISKS.indexOf(risk);
  if (idx <= 0) return false;
  const lower = RISKS.slice(0, idx).flatMap((r) => levels[r] ?? []);
  const atOrAbove = RISKS.slice(idx).flatMap((r) => levels[r] ?? []);
  return lower.some((c) => sameModel(c, candidate)) && !atOrAbove.some((c) => sameModel(c, candidate));
}
function scoreAccount(a, c, lines, now, allowLookAhead) {
  const l = a.lines ?? lines;
  const m = a.models[c.model.toLowerCase()];
  const fives = [a.five, m?.five].filter((w) => w !== null && w !== void 0);
  const sevens = [a.seven, m?.seven].filter((w) => w !== null && w !== void 0);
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
    const tighter2 = sevens.reduce((x, y) => effectivePct(y, now) > effectivePct(x, now) ? y : x);
    const room2 = Math.max(0, l.weekly - effectivePct(tighter2, now));
    const hours2 = tighter2.resetsAt !== null && tighter2.resetsAt > now ? Math.max(1, (tighter2.resetsAt - now) / 36e5) : WEEK_HOURS;
    return { account: a, pace: room2 / hours2, fiveRoom };
  }
  const tighter = fives.reduce((x, y) => effectivePct(y, now) > effectivePct(x, now) ? y : x);
  const room = Math.max(0, l.fiveHour - effectivePct(tighter, now));
  const hours = tighter.resetsAt !== null && tighter.resetsAt > now ? Math.max(1, (tighter.resetsAt - now) / 36e5) : FIVE_HOURS;
  return { account: a, pace: room / hours, fiveRoom };
}
function isFableFull(usage, lines, paused, now) {
  if ((paused[`claude:${FABLE_BUCKET}`] ?? 0) > now) return true;
  if (usage.state !== "on") return false;
  const reading = usage.agents.find((h) => h.agent === "claude");
  if (!reading || reading.state !== "read") return false;
  const reach = reachable(reading.accounts);
  if (!reach.length || !reach.some((a) => a.models[FABLE_BUCKET])) return false;
  const candidate = { agent: "claude", model: FABLE_BUCKET };
  const claudeLines = lines.claude ?? { fiveHour: 90, weekly: 95 };
  return !reach.some((a) => scoreAccount(a, candidate, claudeLines, now, true) !== null);
}
function pickModel({
  risk,
  levels,
  usage,
  lines,
  paused = {},
  fableFallback = "wait",
  started = {},
  runningByAccount = {},
  now
}) {
  const base = [...levels[risk] ?? []];
  const pool = [...base];
  const hasFable = base.some((c) => c.agent === "claude" && c.model.toLowerCase() === FABLE_BUCKET);
  if (hasFable && isFableFull(usage, lines, paused, now) && fableFallback !== "wait") {
    if (!onlyInLowerLevel(levels, risk, fableFallback) && !pool.some((c) => sameModel(c, fableFallback))) {
      pool.push(fableFallback);
    }
  }
  const skipped = [];
  const entries = [];
  for (const [index, c] of pool.entries()) {
    const modelKey = `${c.agent}:${c.model.toLowerCase()}`;
    const bucketKey = bucketKeyOf(usage, c);
    if ((paused[c.agent] ?? 0) > now || (paused[modelKey] ?? 0) > now) {
      skipped.push({ candidate: c, reason: `${c.agent} ${c.model} paused at usage limit` });
      continue;
    }
    if (usage.state !== "on") {
      entries.push({ candidate: c, pace: null, fiveRoom: 0, account: null, bucketKey, index });
      continue;
    }
    const reading = usage.agents.find((h) => h.agent === c.agent);
    if (reading?.state === "unknown" && reading.hold) {
      skipped.push({ candidate: c, reason: `${c.agent} usage lines unknown (${reading.why})` });
      continue;
    }
    if (!reading || reading.state === "unknown") {
      entries.push({ candidate: c, pace: null, fiveRoom: 0, account: null, bucketKey, index });
      continue;
    }
    const active = reading.accounts.find((a) => a.active);
    if (active && LOGIN.includes(active.status)) {
      skipped.push({ candidate: c, reason: `${c.agent} account ${active.id} needs login (${active.status})` });
      continue;
    }
    const reach = reachable(reading.accounts);
    if (!reach.length) {
      entries.push({ candidate: c, pace: null, fiveRoom: 0, account: null, bucketKey, index });
      continue;
    }
    const agentLines = lines[c.agent] ?? { fiveHour: 90, weekly: 95 };
    const strict = reach.flatMap((a) => {
      const s = scoreAccount(a, c, agentLines, now, false);
      return s ? [s] : [];
    });
    const scored = strict.length ? strict : reach.flatMap((a) => {
      const s = scoreAccount(a, c, agentLines, now, true);
      return s ? [s] : [];
    });
    if (!scored.length) {
      skipped.push({ candidate: c, reason: `${c.agent} ${c.model} at its usage limit on every account` });
      continue;
    }
    const running = runningByAccount[c.agent] ?? {};
    const rankedAccounts = scored.map((s) => {
      const busy = Math.max(0, running[s.account.id] ?? 0);
      return { ...s, effectivePace: s.pace / (1 + busy), slot: /^\d+$/.test(s.account.id) ? Number(s.account.id) : Number.MAX_SAFE_INTEGER };
    }).sort((x, y) => y.effectivePace - x.effectivePace || y.fiveRoom - x.fiveRoom || x.slot - y.slot);
    const best = rankedAccounts[0];
    const totalPace = rankedAccounts.reduce((sum, x) => sum + x.effectivePace, 0) / (1 + (started[bucketKey] ?? 0));
    entries.push({
      candidate: c,
      pace: totalPace,
      fiveRoom: best.fiveRoom,
      account: { id: best.account.id, active: best.account.active },
      bucketKey,
      index
    });
  }
  const known = entries.filter((e) => e.pace !== null).sort((x, y) => y.pace - x.pace || y.fiveRoom - x.fiveRoom || x.index - y.index);
  const ordered = entries.map((e) => e.pace === null ? e : known.shift()).map(({ candidate, pace, fiveRoom, account, bucketKey }) => ({ candidate, pace, fiveRoom, account, bucketKey }));
  return { picked: ordered[0] ?? null, ordered, skipped };
}
export {
  bucketKeyOf,
  isFableFull,
  onlyInLowerLevel,
  pickModel
};

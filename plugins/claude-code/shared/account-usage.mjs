import { AGENTS } from "../providers/agent/contract.mjs";
const LOOK_AHEAD_MS = 2 * 36e5;
const STALE_S = 15 * 60;
const BURN_KEPT = 200, BURN_MIN = 5, PAIR_MIN_MS = 10 * 6e4, PAIR_MAX_MS = 60 * 6e4;
const LOGIN = ["relogin_required", "no_credentials"];
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const whole = (n) => Number.isSafeInteger(n) && n >= 0;
const percent = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
const clock = (ms) => `${new Date(ms).toISOString().slice(11, 16)}Z`;
const pct = (w) => w ? `${Math.round(w.pct)}` : "-";
const counted = (accounts) => accounts.filter((a) => a.status === "ok" && a.age <= STALE_S);
const reachable = (accounts) => counted(accounts).filter((a) => !a.held && (a.active || !a.disabled));
const windowed = (accounts) => accounts.flatMap((a) => a.five && a.seven ? [{ a, five: a.five, seven: a.seven }] : []);
function snapshotOf(usage, working, at) {
  const pool = usage.state === "read" ? windowed(counted(usage.accounts)) : [];
  return pool.some(({ a }) => a.active) ? { at, working, accounts: Object.fromEntries(pool.map(({ a, five, seven }) => [a.id, { p5: five.pct, r5: five.resetsAt, p7: seven.pct, r7: seven.resetsAt, ...a.lines ? { lines: a.lines } : {} }])) } : null;
}
function parseUsageSamples(text) {
  let doc;
  try {
    doc = JSON.parse(text ?? "");
  } catch {
    return null;
  }
  if (!isObject(doc)) return null;
  const reset = (v) => v === null || whole(v);
  const ownLines = (l) => l === void 0 || isObject(l) && percent(l["fiveHour"]) && percent(l["weekly"]);
  const valid = (h) => {
    if (!isObject(h) || !Array.isArray(h["samples"])) return false;
    const { reading, samples } = h;
    return (reading === null || isObject(reading) && whole(reading["at"]) && whole(reading["working"]) && isObject(reading["accounts"]) && Object.entries(reading["accounts"]).every(([id, a]) => id && isObject(a) && percent(a["p5"]) && percent(a["p7"]) && reset(a["r5"]) && reset(a["r7"]) && ownLines(a["lines"]))) && samples.every((s) => isObject(s) && whole(s["at"]) && [s["workerHours"], s["points5"], s["points7"]].every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0));
  };
  return Object.entries(doc).every(([agent, h]) => AGENTS.includes(agent) && valid(h)) ? doc : null;
}
function nextUsageSamples(kept, now) {
  const old = kept.reading;
  if (old && now.at - old.at < PAIR_MIN_MS) return kept;
  if (!old || now.at - old.at > PAIR_MAX_MS || old.working < 1 || now.working < 1) return { reading: now, samples: kept.samples };
  const moved = (was, is) => was !== null && is !== null && is - was > PAIR_MAX_MS;
  const pairs = Object.entries(now.accounts).flatMap(([id, a]) => old.accounts[id] ? [[old.accounts[id], a]] : []);
  if (pairs.some(([b, a]) => moved(b.r5, a.r5) || moved(b.r7, a.r7))) return { reading: now, samples: kept.samples };
  let points5 = 0, points7 = 0;
  for (const [b, a] of pairs) {
    points5 += Math.max(0, a.p5 - b.p5);
    points7 += Math.max(0, a.p7 - b.p7);
  }
  const workerHours = (old.working + now.working) / 2 * ((now.at - old.at) / 36e5);
  return { reading: now, samples: [...kept.samples, { at: now.at, workerHours, points5, points7 }].slice(-BURN_KEPT) };
}
function burn(samples) {
  if (samples.length < BURN_MIN) return { b5: null, b7: null };
  const hours = samples.reduce((s, x) => s + x.workerHours, 0);
  const rate = (points) => hours > 0 && points > 0 ? points / hours : null;
  return { b5: rate(samples.reduce((s, x) => s + x.points5, 0)), b7: rate(samples.reduce((s, x) => s + x.points7, 0)) };
}
function roomOf(usage, { agent, model }) {
  const reading = usage.state === "on" ? usage.agents.find((h) => h.agent === agent) : void 0;
  const a = reading?.state === "read" ? counted(reading.accounts).find((x) => x.active) : void 0;
  const m = a?.models[model.toLowerCase()];
  const used = [a?.five, a?.seven, m?.five, m?.seven].flatMap((w) => w ? [w.pct] : []);
  return used.length ? 100 - Math.max(...used) : null;
}
function urgencyOf(usage, c, now) {
  const room = roomOf(usage, c);
  if (room === null || room <= 0) return room;
  const reading = usage.state === "on" ? usage.agents.find((h) => h.agent === c.agent) : void 0;
  const per = (reading?.state === "read" ? reachable(reading.accounts) : []).flatMap((a) => {
    const w = [a.seven, a.models[c.model.toLowerCase()]?.seven].reduce((x, y) => !x || y && y.pct > x.pct ? y : x, null);
    return w && w.resetsAt !== null ? [Math.max(0, 100 - w.pct) / Math.max(1, (w.resetsAt - now) / 36e5)] : [];
  });
  return per.length ? per.reduce((sum, x) => sum + x, 0) : null;
}
function routed(candidates, { graded, critical, usage, started, now }) {
  if (critical) return [...candidates.slice(0, 1), ...routed(candidates.slice(1), { graded, critical: false, usage, started, now })];
  if (!graded) return candidates;
  const room = new Map(candidates.map((c) => {
    const u = urgencyOf(usage, c, now);
    return [c, u === null ? null : u / (1 + (started[c.agent] ?? 0))];
  }));
  const known = candidates.filter((c) => room.get(c) !== null).sort((x, y) => room.get(y) - room.get(x));
  return candidates.map((c) => room.get(c) === null ? c : known.shift());
}
const unpaused = (order, paused, now) => order.filter((c) => !((paused[c.agent] ?? 0) > now));
const accountName = (accounts, id) => {
  const place = accounts.findIndex((a) => a.id === id) + 1;
  return /^\d+$/.test(id) ? id : place ? `${place}` : null;
};
function heldBy(usage, limits, now, picks) {
  const read = new Map(usage.state === "on" ? usage.agents.flatMap((h) => h.state === "read" ? [[h.agent, h.accounts]] : []) : []);
  const paused = {};
  const settled = [];
  const holds = /* @__PURE__ */ new Map();
  for (const [k, t] of Object.entries(limits)) {
    const at = k.indexOf("@");
    if (at < 0) {
      if (!read.has(k)) paused[k] = Math.max(paused[k] ?? 0, t);
      else settled.push(k);
      continue;
    }
    const agent = k.slice(0, at);
    if (t > now) holds.set(agent, (holds.get(agent) ?? /* @__PURE__ */ new Map()).set(k.slice(at + 1), t));
  }
  const held = {};
  const marked = /* @__PURE__ */ new Map();
  const pause = (agent, until, ids, accounts) => {
    paused[agent] = Math.max(paused[agent] ?? 0, until);
    held[agent] = ids.flatMap((id) => accountName(accounts, id) ?? []);
  };
  for (const [agent, ids] of holds) {
    const accounts = read.get(agent);
    if (!accounts) {
      pause(agent, Math.max(...ids.values()), [...ids.keys()], []);
      continue;
    }
    const lift = picks(agent);
    const next = accounts.map((a) => !ids.has(a.id) ? a : !a.active ? { ...a, disabled: true } : lift ? { ...a, held: true } : a);
    marked.set(agent, next);
    const signedIn = accounts.find((a) => a.active && ids.has(a.id));
    const out = accounts.filter((a) => ids.has(a.id));
    if (signedIn && !lift) pause(agent, ids.get(signedIn.id), [signedIn.id], accounts);
    else if (out.length && !reachable(next).length) pause(agent, Math.min(...out.map((a) => ids.get(a.id))), out.map((a) => a.id), accounts);
  }
  if (usage.state === "off") return { usage, paused, held, settled };
  return { usage: { state: "on", agents: usage.agents.map((h) => h.state === "read" && marked.has(h.agent) ? { ...h, accounts: marked.get(h.agent) } : h) }, paused, held, settled };
}
const UNREAD_PAUSE = 60 * 6e4;
function resetOf(said, usage, agent, now, id) {
  if (said !== null) return said;
  const reading = usage.state === "on" ? usage.agents.find((h) => h.agent === agent) : void 0;
  const a = reading?.state === "read" ? counted(reading.accounts).find((x) => id === void 0 ? x.active : x.id === id) : void 0;
  const resets = (a ? [a.five, a.seven, ...Object.values(a.models).flatMap((m) => [m.five, m.seven])] : []).flatMap((w) => w && w.pct >= 100 && w.resetsAt !== null && w.resetsAt > now ? [w.resetsAt] : []);
  return resets.length ? Math.max(...resets) : now + UNREAD_PAUSE;
}
function usageNumbers(usage) {
  if (usage.state === "off") return [`usage: off (${usage.why})`];
  const windows = (a) => a.five || a.seven ? `${pct(a.five)}/${pct(a.seven)}%` : `models ${[...new Set(Object.values(a.models).map((w) => `${pct(w.five)}/${pct(w.seven)}%`))].join(" ") || "none"}`;
  return usage.agents.map((h) => `${h.agent} usage by ${h.reader}: ${h.state === "unknown" ? `unknown (${h.why})` : h.accounts.map((a) => `${a.active ? "*" : ""}${a.id} ${a.status === "ok" ? `${windows(a)}${a.age > STALE_S ? " stale" : ""}${a.disabled ? " off" : ""}` : a.status}`).join(", ") || "no accounts"}`);
}
function usageReport(samples, lines) {
  const iso = (ms) => ms === null ? null : new Date(ms).toISOString();
  return { agents: Object.keys(lines).flatMap((agent) => {
    const reading = samples?.[agent]?.reading;
    if (!reading) return [];
    const { fiveHour, weekly, layer } = lines[agent];
    return [{ agent, readAt: iso(reading.at), accounts: Object.entries(reading.accounts).map(([id, a], i) => ({
      account: /^\d+$/.test(id) ? Number(id) : i + 1,
      fiveHour: { pct: a.p5, resetsAt: iso(a.r5) },
      sevenDay: { pct: a.p7, resetsAt: iso(a.r7) },
      lines: a.lines ? { ...a.lines, from: "account" } : { fiveHour, weekly, from: layer }
    })) }];
  }) };
}
function usageTerms(usage, rate, candidate, now, lines) {
  if (usage.state === "off" || candidate === null) return { terms: [], numbers: [] };
  const { agent, model } = candidate;
  const reading = usage.agents.find((h) => h.agent === agent);
  if (reading?.state === "unknown" && reading.hold) return { terms: [{ value: 0, by: "usage-lines", reason: `${agent} usage lines unknown (${reading.reader}: ${reading.why})` }], numbers: [] };
  if (!reading || reading.state === "unknown") return { terms: [], numbers: [`${agent} usage unknown${reading ? ` (${reading.reader}: ${reading.why})` : ""}`] };
  const active = reading.accounts.find((a) => a.active);
  if (active && LOGIN.includes(active.status)) return { terms: [{ value: 0, by: "account", reason: `${agent} account ${active.id} needs a login (${active.status})` }], numbers: [] };
  const reach = reachable(reading.accounts);
  if (!reach.length) return { terms: [], numbers: [`${agent} usage unknown (${reading.reader}: no account read ok within ${STALE_S / 60} min)`] };
  const until = now + LOOK_AHEAD_MS, hours = LOOK_AHEAD_MS / 36e5;
  const resets5 = (five) => five.resetsAt !== null && five.resetsAt <= until;
  const of = (a) => a.lines ?? lines[agent];
  const under = (w, l) => (!w.five || w.five.pct < l.fiveHour || resets5(w.five)) && (!w.seven || w.seven.pct < l.weekly);
  const terms = [];
  const pool = windowed(reach);
  let room = "";
  if (pool.length) {
    const room5 = pool.filter(({ a, seven }) => seven.pct < of(a).weekly).reduce((s, { a, five }) => s + Math.max(0, of(a).fiveHour - (resets5(five) ? 0 : five.pct)), 0);
    const room7 = pool.filter(({ a, five }) => five.pct < of(a).fiveHour || resets5(five)).reduce((s, { a, seven }) => s + Math.max(0, of(a).weekly - seven.pct), 0);
    room = `, ${agent} 5-hour room ${room5.toFixed(0)}, 7-day room ${room7.toFixed(0)}`;
    const earliest = (w) => {
      const resets = pool.map((p) => p[w].resetsAt).filter((t) => t !== null);
      return resets.length ? `, earliest reset ${clock(Math.max(now, Math.min(...resets)))}` : "";
    };
    if (pool.every(({ a, seven }) => seven.pct >= of(a).weekly)) terms.push({ value: 0, by: "usage-7d", reason: `every ${agent} account at its 7-day line${earliest("seven")}` });
    else if (room7 > 0 && rate.b7 !== null) terms.push({ value: Math.floor(room7 / (rate.b7 * hours)), by: "usage-7d", reason: `${agent} 7-day room ${room7.toFixed(0)} points at ${rate.b7.toFixed(1)} per worker-hour` });
    if (room5 <= 0) terms.push({ value: 0, by: "usage-5h", reason: `every ${agent} account at its 5-hour line${earliest("five")}` });
    else if (rate.b5 !== null) terms.push({ value: Math.floor(room5 / (rate.b5 * hours)), by: "usage-5h", reason: `${agent} 5-hour room ${room5.toFixed(0)} points at ${rate.b5.toFixed(1)} per worker-hour` });
  }
  const key = model.toLowerCase();
  const fits = (a) => under(a, of(a)) && (!a.models[key] || under(a.models[key], of(a)));
  if (reach.some((a) => a.models[key]) && !reach.some(fits)) terms.push({ value: 0, by: "model-window", reason: `the ${model} window is at its line on every ${agent} account with room` });
  const shown = (b) => b === null ? "unknown" : b.toFixed(1);
  return { terms, numbers: pool.length ? [`${agent} burn ${shown(rate.b5)}/${shown(rate.b7)} per worker-hour${room}`] : [] };
}
export {
  LOOK_AHEAD_MS,
  accountName,
  burn,
  counted,
  heldBy,
  nextUsageSamples,
  parseUsageSamples,
  resetOf,
  roomOf,
  routed,
  snapshotOf,
  unpaused,
  urgencyOf,
  usageNumbers,
  usageReport,
  usageTerms
};

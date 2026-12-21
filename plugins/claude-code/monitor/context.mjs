const REWRITE = 0.5;
const FLAG = 2;
const MINUTE = 6e4;
const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const byKey = (a, b) => a < b ? -1 : a > b ? 1 : 0;
class ContextScan {
  transcripts = [];
  results = /* @__PURE__ */ new Map();
  counted = /* @__PURE__ */ new Set();
  // A transcript's model calls in their order, the compactions between them, the calls left out, and its role once known.
  transcript(agent, project, session, role) {
    const t = { agent, project, session, role, calls: [], partial: false };
    this.transcripts.push(t);
    let compacted = false;
    return {
      skip: () => {
        if (!t.calls.length) t.partial = true;
      },
      role: (role2) => {
        t.role = role2;
      },
      call: (at, prompt, rewritten, model, longCache = false) => {
        if (!Number.isFinite(at)) return;
        t.calls.push({ at, prompt, rewritten, model, longCache, compacted });
        compacted = false;
      },
      compaction: () => {
        compacted = true;
      }
    };
  }
  // A tool result of chars characters in a session's transcript, counted once per call id: a resumed session repeats the results
  // of the one it continues.
  result(agent, project, session, name, chars, call) {
    if (call !== void 0) {
      if (this.counted.has(`${agent}\0${call}`)) return;
      this.counted.add(`${agent}\0${call}`);
    }
    const key = [agent, project, session, name].join("\0");
    const row = this.results.get(key) ?? { agent, project, session, name, count: 0, largest: 0, total: 0 };
    row.count++;
    row.largest = Math.max(row.largest, chars);
    row.total += chars;
    this.results.set(key, row);
  }
  // The rows: label gives a transcript's shown project and repository, null when --project leaves it out; role its role (reviewer
  // in place of the one it was read with); waits the CI watches of a session, as [from, to] times.
  rows(label, role, waits) {
    const groups = /* @__PURE__ */ new Map();
    const rewrites = /* @__PURE__ */ new Map();
    for (const t of this.transcripts) {
      const shown = label(t.project, t.session);
      if (!shown || !t.calls.length) continue;
      if (!t.partial) {
        const r = role(t);
        const key = [t.agent, shown.project, shown.repo ?? "", r].join("\0");
        const group = groups.get(key) ?? groups.set(key, { agent: t.agent, ...shown, role: r, startups: [], calls: 0, resend: 0 }).get(key);
        const startup2 = t.calls[0].prompt;
        group.startups.push(startup2);
        group.calls += t.calls.length;
        group.resend += startup2 * t.calls.length;
      }
      let longCache = false;
      for (let i = 1; i < t.calls.length; i++) {
        const before = t.calls[i - 1];
        const call = t.calls[i];
        longCache ||= before.longCache;
        if (call.rewritten <= call.prompt * REWRITE) continue;
        const cause = call.at - before.at > (longCache ? 60 : 5) * MINUTE ? waits(t.session).some(([from, to]) => from < call.at && to > before.at) ? "ci-wait" : "expired" : call.model !== before.model ? "model" : call.compacted ? "compaction" : "prefix";
        const at = [t.agent, shown.project, shown.repo ?? "", cause].join("\0");
        const row = rewrites.get(at) ?? rewrites.set(at, { agent: t.agent, ...shown, cause, count: 0, tokens: 0 }).get(at);
        row.count++;
        row.tokens += call.rewritten;
      }
    }
    const startup = [...groups].sort(([a], [b]) => byKey(a, b)).map(([, g]) => ({ agent: g.agent, project: g.project, repo: g.repo, role: g.role, sessions: g.startups.length, tokens: median(g.startups), calls: g.calls, resend: g.resend, flagged: false }));
    for (const row of startup) {
      const others = startup.filter((o) => o !== row && o.agent === row.agent).map((o) => o.tokens);
      row.flagged = others.length > 0 && row.tokens >= FLAG * median(others);
    }
    return {
      startup,
      cache_rewrites: [...rewrites].sort(([a], [b]) => byKey(a, b)).map(([, row]) => row),
      tool_results: toolResults([...this.results.values()].filter((r) => label(r.project, r.session) !== null))
    };
  }
}
function toolResults(rows) {
  const sums = /* @__PURE__ */ new Map();
  for (const r of rows) {
    const key = `${r.agent}\0${r.name}`;
    const sum = sums.get(key) ?? sums.set(key, { agent: r.agent, name: r.name, count: 0, largest: 0, total: 0 }).get(key);
    sum.count += r.count;
    sum.largest = Math.max(sum.largest, r.largest);
    sum.total += r.total;
  }
  return [...sums].sort(([a], [b]) => byKey(a, b)).map(([, row]) => row);
}
function resultChars(content) {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  return content.reduce((n, b) => n + (typeof b?.text === "string" ? b.text.length : 0), 0);
}
function contextMarkdown(rows, agentName) {
  const lines = ["", "Startup context (first call's prompt, median per group; resend: startup times calls):", "", "| Agent | Repository | Project | Role | Sessions | Startup | Calls | Resend | Flag |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |"];
  for (const s of rows.startup.toSorted((a, b) => b.resend - a.resend).slice(0, 10)) lines.push(`| ${agentName(s.agent)} | ${s.repo ?? ""} | ${s.project} | ${s.role} | ${s.sessions} | ${s.tokens} | ${s.calls} | ${s.resend} | ${s.flagged ? `${FLAG}x` : ""} |`);
  lines.push("", "Cache rewrites:", "", "| Agent | Cause | Calls | Tokens |", "| --- | --- | --- | --- |");
  const causes = /* @__PURE__ */ new Map();
  for (const r of rows.cache_rewrites) {
    const key = `${r.agent}\0${r.cause}`;
    const c = causes.get(key) ?? causes.set(key, { agent: r.agent, cause: r.cause, count: 0, tokens: 0 }).get(key);
    c.count += r.count;
    c.tokens += r.tokens;
  }
  for (const c of [...causes.values()].sort((a, b) => b.tokens - a.tokens)) lines.push(`| ${agentName(c.agent)} | ${c.cause} | ${c.count} | ${c.tokens} |`);
  lines.push("", "Largest tool results (characters):", "", "| Tool | Agent | Results | Largest | Total |", "| --- | --- | --- | --- | --- |");
  for (const t of rows.tool_results.toSorted((a, b) => b.largest - a.largest).slice(0, 10)) lines.push(`| ${t.name} | ${agentName(t.agent)} | ${t.count} | ${t.largest} | ${t.total} |`);
  return lines;
}
export {
  ContextScan,
  contextMarkdown,
  resultChars
};

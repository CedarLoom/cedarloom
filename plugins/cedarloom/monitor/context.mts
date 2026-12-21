// The context measures of the usage scan (monitor.context): what each transcript's first model call loads, the calls after it that
// rewrite most of their prompt's cache, each under its cause, and the largest tool results per tool. Counts and names only.

// A model call: its time, its prompt's tokens (uncached input, cache writes and cache reads), the tokens it wrote again (a cache
// write, or on Codex the uncached input), its model, whether its usage names a one-hour cache write, and whether a compaction came
// before it.
type Call = { at: number; prompt: number; rewritten: number; model: string; longCache: boolean; compacted: boolean };
// partial: a model call before the first one counted was left out (before --since, or repeated from the session it resumes), so
// its first counted call is no startup.
type Transcript = { agent: string; project: string; session: string; role: string; calls: Call[]; partial: boolean };
// The cause of a cache rewrite, in the order they are judged.
type Cause = 'expired' | 'ci-wait' | 'model' | 'compaction' | 'prefix';
// A rewrite: more than half of a call's prompt written to the cache again.
const REWRITE = 0.5;
// A group at FLAG times the median of its agent's other groups loads too much at startup.
const FLAG = 2;
const MINUTE = 60_000;

export type ContextRows = {
  startup: { agent: string; project: string; repo: string | null; role: string; sessions: number; tokens: number; calls: number; resend: number; flagged: boolean }[];
  cache_rewrites: { agent: string; project: string; repo: string | null; cause: Cause; count: number; tokens: number }[];
  tool_results: { agent: string; name: string; count: number; largest: number; total: number }[];
};

const median = (values: number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};
const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export class ContextScan {
  private readonly transcripts: Transcript[] = [];
  private readonly results = new Map<string, { agent: string; project: string; session: string; name: string; count: number; largest: number; total: number }>();
  private readonly counted = new Set<string>();

  // A transcript's model calls in their order, the compactions between them, the calls left out, and its role once known.
  transcript(agent: string, project: string, session: string, role: string) {
    const t: Transcript = { agent, project, session, role, calls: [], partial: false };
    this.transcripts.push(t);
    let compacted = false;
    return {
      skip: () => { if (!t.calls.length) t.partial = true; },
      role: (role: string) => { t.role = role; },
      call: (at: number, prompt: number, rewritten: number, model: string, longCache = false) => {
        if (!Number.isFinite(at)) return;
        t.calls.push({ at, prompt, rewritten, model, longCache, compacted });
        compacted = false;
      },
      compaction: () => { compacted = true; },
    };
  }

  // A tool result of chars characters in a session's transcript, counted once per call id: a resumed session repeats the results
  // of the one it continues.
  result(agent: string, project: string, session: string, name: string, chars: number, call?: string) {
    if (call !== undefined) {
      if (this.counted.has(`${agent}\0${call}`)) return;
      this.counted.add(`${agent}\0${call}`);
    }
    const key = [agent, project, session, name].join('\0');
    const row = this.results.get(key) ?? { agent, project, session, name, count: 0, largest: 0, total: 0 };
    row.count++;
    row.largest = Math.max(row.largest, chars);
    row.total += chars;
    this.results.set(key, row);
  }

  // The rows: label gives a transcript's shown project and repository, null when --project leaves it out; role its role (reviewer
  // in place of the one it was read with); waits the CI watches of a session, as [from, to] times.
  rows(label: (project: string, session: string) => { project: string; repo: string | null } | null, role: (t: { session: string; role: string }) => string, waits: (session: string) => [number, number][]): ContextRows {
    const groups = new Map<string, { agent: string; project: string; repo: string | null; role: string; startups: number[]; calls: number; resend: number }>();
    const rewrites = new Map<string, ContextRows['cache_rewrites'][number]>();
    for (const t of this.transcripts) {
      const shown = label(t.project, t.session);
      if (!shown || !t.calls.length) continue;
      if (!t.partial) {
        const r = role(t);
        const key = [t.agent, shown.project, shown.repo ?? '', r].join('\0');
        const group = groups.get(key) ?? groups.set(key, { agent: t.agent, ...shown, role: r, startups: [], calls: 0, resend: 0 }).get(key)!;
        const startup = t.calls[0]!.prompt;
        group.startups.push(startup);
        group.calls += t.calls.length;
        group.resend += startup * t.calls.length;
      }
      // Whether a call before this one wrote a one-hour cache, which outlives a longer gap.
      let longCache = false;
      for (let i = 1; i < t.calls.length; i++) {
        const before = t.calls[i - 1]!;
        const call = t.calls[i]!;
        longCache ||= before.longCache;
        if (call.rewritten <= call.prompt * REWRITE) continue;
        const cause: Cause = call.at - before.at > (longCache ? 60 : 5) * MINUTE
          ? (waits(t.session).some(([from, to]) => from < call.at && to > before.at) ? 'ci-wait' : 'expired')
          : call.model !== before.model ? 'model' : call.compacted ? 'compaction' : 'prefix';
        const at = [t.agent, shown.project, shown.repo ?? '', cause].join('\0');
        const row = rewrites.get(at) ?? rewrites.set(at, { agent: t.agent, ...shown, cause, count: 0, tokens: 0 }).get(at)!;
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
      tool_results: toolResults([...this.results.values()].filter((r) => label(r.project, r.session) !== null)),
    };
  }
}

// The tool results per agent and tool.
function toolResults(rows: { agent: string; name: string; count: number; largest: number; total: number }[]): ContextRows['tool_results'] {
  const sums = new Map<string, ContextRows['tool_results'][number]>();
  for (const r of rows) {
    const key = `${r.agent}\0${r.name}`;
    const sum = sums.get(key) ?? sums.set(key, { agent: r.agent, name: r.name, count: 0, largest: 0, total: 0 }).get(key)!;
    sum.count += r.count;
    sum.largest = Math.max(sum.largest, r.largest);
    sum.total += r.total;
  }
  return [...sums].sort(([a], [b]) => byKey(a, b)).map(([, row]) => row);
}

// The characters of a tool result's content: a string, or the text of its blocks.
export function resultChars(content: unknown): number {
  if (typeof content === 'string') return content.length;
  if (!Array.isArray(content)) return 0;
  return content.reduce((n: number, b: unknown) => n + (typeof (b as { text?: unknown } | null)?.text === 'string' ? (b as { text: string }).text.length : 0), 0);
}

// The three lists of the usage report's table: the startup groups with the most resent tokens, the rewrites by cause, and the ten
// largest tool results.
export function contextMarkdown(rows: ContextRows, agentName: (agent: string) => string): string[] {
  const lines = ['', 'Startup context (first call\'s prompt, median per group; resend: startup times calls):', '', '| Agent | Repository | Project | Role | Sessions | Startup | Calls | Resend | Flag |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |'];
  for (const s of rows.startup.toSorted((a, b) => b.resend - a.resend).slice(0, 10)) lines.push(`| ${agentName(s.agent)} | ${s.repo ?? ''} | ${s.project} | ${s.role} | ${s.sessions} | ${s.tokens} | ${s.calls} | ${s.resend} | ${s.flagged ? `${FLAG}x` : ''} |`);
  lines.push('', 'Cache rewrites:', '', '| Agent | Cause | Calls | Tokens |', '| --- | --- | --- | --- |');
  const causes = new Map<string, { agent: string; cause: string; count: number; tokens: number }>();
  for (const r of rows.cache_rewrites) {
    const key = `${r.agent}\0${r.cause}`;
    const c = causes.get(key) ?? causes.set(key, { agent: r.agent, cause: r.cause, count: 0, tokens: 0 }).get(key)!;
    c.count += r.count;
    c.tokens += r.tokens;
  }
  for (const c of [...causes.values()].sort((a, b) => b.tokens - a.tokens)) lines.push(`| ${agentName(c.agent)} | ${c.cause} | ${c.count} | ${c.tokens} |`);
  lines.push('', 'Largest tool results (characters):', '', '| Tool | Agent | Results | Largest | Total |', '| --- | --- | --- | --- | --- |');
  for (const t of rows.tool_results.toSorted((a, b) => b.largest - a.largest).slice(0, 10)) lines.push(`| ${t.name} | ${agentName(t.agent)} | ${t.count} | ${t.largest} | ${t.total} |`);
  return lines;
}

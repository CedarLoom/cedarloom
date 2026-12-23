// What sessions cost in US dollars at public list prices, from ccusage, which the cedarloom command brings along: it reads the same
// transcripts as the usage scan. CedarLoom holds no price of its own. ccusage always runs with --offline and DO_NOT_TRACK=1, so no
// call leaves the machine.
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, sep } from 'node:path';
import { type Agent, HOSTS, isAgent } from '@cedarloom/hosts/registry';
import { claudeProjects, stateFolder } from '@cedarloom/shared/state';

// What ccusage says a session spent on a model: its cost, null without a price for the model, and its tokens of all kinds.
type Spend = { usd: number | null; tokens: number };
// Per agent and session id, the spend per model; failed: why an agent's sessions have no cost.
export type SessionCosts = { sessions: { [A in Agent]?: Record<string, Record<string, Spend>> }; failed: string[] };

type Doc = Record<string, unknown>;
const doc = (value: unknown): Doc => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Doc : {});
const list = (value: unknown): Doc[] => (Array.isArray(value) ? value.map(doc) : []);
const count = (value: unknown) => (typeof value === 'number' && value >= 0 ? value : 0);

// The host's own Claude Code folders. A sandboxed job's private home stays out: a worker writes it, and could plant a file there that
// ccusage would wait on.
const claudeFolders = () => {
  const jobs = stateFolder() + sep;
  return claudeProjects().filter((folder, i) => i === 0 || !folder.startsWith(jobs)).map(dirname).filter((folder) => !folder.includes(',')).join(',');
};

// A session of ccusage's output for an agent: its id as the scan names it, and its spend per model.
function sessionOf(agent: Agent, session: Doc): [string, Record<string, Spend>] {
  const id = String(session['sessionId']);
  if (agent !== 'codex') {
    const models = list(session['modelBreakdowns']).map((m) => ({ name: String(m['modelName']), usd: m['missingPricing'] === true ? null : count(m['cost']), output: count(m['outputTokens']), tokens: count(m['inputTokens']) + count(m['outputTokens']) + count(m['cacheCreationTokens']) + count(m['cacheReadTokens']) }));
    // Only the session's total and the costs have OpenCode's reasoning tokens: they split here by the models' output tokens.
    const sum = (key: 'output' | 'tokens') => models.reduce((n, m) => n + m[key], 0), output = sum('output'), reasoning = agent === 'opencode' ? Math.max(0, count(session['totalTokens']) - sum('tokens')) : 0;
    return [id, Object.fromEntries(models.map((m) => [m.name, { usd: m.usd, tokens: m.tokens + reasoning * (output ? m.output / output : 1 / models.length) }]))];
  }
  // For Codex it names a session by its file, <year>/<month>/<day>/rollout-<time>-<id>, and gives one cost for all its models, which
  // splits here by their tokens.
  const models = Object.entries(doc(session['models'])).map(([name, m]) => ({ name, tokens: count(doc(m)['totalTokens']), priced: doc(m)['missingPricing'] !== true }));
  const priced = models.reduce((n, m) => n + (m.priced ? m.tokens : 0), 0);
  return [id.split('/').at(-1)!.slice('rollout-2026-01-01T00-00-00-'.length), Object.fromEntries(models.map((m) => [m.name, { usd: m.priced ? count(session['costUSD']) * (priced ? m.tokens / priced : 0) : null, tokens: m.tokens }]))];
}

// How long all its runs of one command may take: the app stops a command after 120 seconds.
const MAX_MS = 90_000;

// The cost of the sessions of agents since a time (ms; 0: all) by the ccusage at file, or '' where it is not installed.
export function sessionCosts(file: string, agents: Iterable<string>, since = 0): SessionCosts {
  const costs: SessionCosts = { sessions: {}, failed: [] };
  if (!file) return { sessions: {}, failed: ['ccusage is not installed beside the cedarloom command: install @cedarloom/cli again'] };
  const args = ['session', '--json', '--offline', '--timezone', 'UTC', ...(since > 0 ? ['--since', new Date(since).toISOString().slice(0, 10).replaceAll('-', '')] : [])];
  const until = Date.now() + MAX_MS;
  for (const agent of agents) {
    if (!isAgent(agent)) continue;
    // SIGTERM, which its Node.js wrapper passes on to the program that reads the transcripts.
    // From the home folder: ccusage reads a config file of the folder it runs in, which a repository could bring.
    const run = spawnSync(process.execPath, [file, agent, ...args], { cwd: homedir(), env: { ...process.env, DO_NOT_TRACK: '1', ...(agent === 'claude' ? { CLAUDE_CONFIG_DIR: claudeFolders() } : {}) }, encoding: 'utf8', maxBuffer: 1 << 30, timeout: Math.max(1, until - Date.now()), killSignal: 'SIGTERM', windowsHide: true });
    let sessions: unknown;
    try { sessions = run.status === 0 ? doc(JSON.parse(run.stdout))['sessions'] : undefined; } catch { /* reported below */ }
    if (!Array.isArray(sessions)) {
      costs.failed.push(`ccusage gave no costs for ${HOSTS[agent].name}: ${run.error?.message ?? ((run.stderr ?? '').trim().split('\n')[0] || (run.status === 0 ? 'its output has no sessions' : `exit ${run.status ?? run.signal}`))}`);
      continue;
    }
    // A session with transcripts in two project folders has a row for each.
    const spent = new Map<string, Map<string, Spend>>();
    for (const [id, models] of list(sessions).map((s) => sessionOf(agent, s))) for (const [model, spend] of Object.entries(models)) added(spent.get(id) ?? spent.set(id, new Map()).get(id)!, model, spend);
    costs.sessions[agent] = Object.fromEntries([...spent].map(([id, models]) => [id, Object.fromEntries(models)]));
  }
  return costs;
}

// The spend of a model in models: Antigravity's transcripts name a model with its effort (gemini-3-pro-high), ccusage without.
const named = (models: Map<string, Spend>, model: string) => models.get(model) ?? models.get(model.replace(/-(?:low|medium|high)$/, ''));
const added = (into: Map<string, Spend>, model: string, { usd, tokens }: Spend) => {
  const sum = into.get(model);
  into.set(model, sum ? { usd: sum.usd === null || usd === null ? null : sum.usd + usd, tokens: sum.tokens + tokens } : { usd, tokens });
};

// The dollars per token of a model in a session: what ccusage gives the session's transcripts (their ids in parts) on that model, else
// the model's average over all sessions of the agent, as for a sandboxed worker's session or one whose transcript is gone (own false);
// null where ccusage has no price or never saw the model.
export type Price = { rate: number; own: boolean };
export function prices(costs: SessionCosts): (agent: string, parts: string[], model: string) => Price | null {
  const averages = new Map<string, Map<string, Spend>>();
  for (const [agent, sessions] of Object.entries(costs.sessions)) {
    const models = new Map<string, Spend>();
    for (const session of Object.values(sessions)) for (const [model, spend] of Object.entries(session)) added(models, model, spend);
    averages.set(agent, models);
  }
  const rate = (spend: Spend | undefined, own: boolean): Price | null => (spend && spend.usd !== null && spend.tokens > 0 ? { rate: spend.usd / spend.tokens, own } : null);
  return (agent, parts, model) => {
    const sessions = isAgent(agent) ? costs.sessions[agent] : undefined;
    if (!sessions) return null;
    const own = new Map<string, Spend>();
    for (const part of parts) for (const [name, spend] of Object.entries(Object.hasOwn(sessions, part) ? sessions[part]! : {})) added(own, name, spend);
    const spend = named(own, model);
    return spend ? rate(spend, true) : rate(named(averages.get(agent)!, model), false);
  };
}

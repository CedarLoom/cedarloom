// The models a role runs on from a session: a grade's rows on its agent, and the candidate a reviewer runs.
import type { AgentUsage } from '@cedarloom/hosts/agent/contract';
import { type Agent, HOSTS } from '@cedarloom/hosts/registry';
import { roomOf, urgencyOf, type Usage } from './account-usage.mts';
import { openRoutes, readAccounts } from './provider-reads.mts';
import { candidate, type Candidate, type Grade, type Grades, type Role, rowsOf, withEffort } from './settings-roles.mts';
import { type Env, shown } from './values.mts';

// The OpenCode model of each open model, null where no route takes it now (packages/providers/src/model/run.mts).
export type Routes = (models: string[]) => Record<string, string | null>;

// The candidates a grade runs on agent: its rows there; on OpenCode, the first open model of its list that a route takes now (routes),
// as that route's OpenCode model. None where the agent has no row, or no open model of the grade has a route: a pick treats an
// unavailable model as absent and never takes another grade's.
export function rowsOn(table: Grades, agent: Agent, grade: Grade, routes: Routes): Candidate[] {
  if (HOSTS[agent].grade !== 'openModels') return rowsOf(table, agent, grade).map((row) => ({ ...row, agent }));
  const rows = rowsOf(table, agent, grade);
  if (!rows.length) return [];
  const found = routes(rows.map((r) => r.model));
  const model = rows.map((r) => found[r.model]).find((m) => typeof m === 'string');
  return model ? [{ agent, model }] : [];
}

// A command reviewer by its command line, cut at 100 characters: shown in full it would fill every session's context; its run line is in --json.
export const commandLabel = (r: { command: string }) => `command \`${shown(r.command.length > 100 ? `${r.command.slice(0, 100)}...` : r.command)}\``;

// Inside a sandbox (CEDARLOOM_SANDBOX, which each sandbox provider but none sets) Codex and Antigravity cannot review by a run line:
// each starts a sandbox of its own, which neither srt nor a container can hold. The session's own agent reviews as its subagent, which
// starts none.
const NESTED: string[] = ['codex', 'antigravity'];
export const SANDBOXED_REVIEW = 'cannot run inside the sandbox, which holds neither Codex\'s nor Antigravity\'s own sandbox';

// The candidate a reviewer runs from a session on agent: a candidate list's first one that runs there, on agent or by its run line. A
// grade runs one of its rows on agent or another agent's row with a run line; another agent's row takes the review when its usage room
// (read, only for two or more, roomOf()) is more than the first row's, or on equal room, as another vendor than the session's builder,
// and the session agent's next row when its room is more. Inside a sandbox (env) the pick leaves out Codex and Antigravity but on the session's agent: null when that leaves none. On OpenCode the row is the
// grade's first open model a route takes now (rowsOn, routes).
export function pickReviewer(r: Role, agent: Agent, grades: Grades, read: (agents: Agent[]) => AgentUsage[] = readAccounts, env: Env = process.env, routes: Routes = (models) => openRoutes(models, { env })): Candidate | null | undefined {
  const runs = (c: Candidate) => !env['CEDARLOOM_SANDBOX'] || !NESTED.includes(c.agent) || c.agent === agent;
  if (r.grade === undefined) {
    const found = r.candidates.filter((c) => c.agent === agent || c.run);
    const runnable = found.filter(runs);
    if (!runnable.length) return found.length ? null : undefined;
    if (!r.byRisk || runnable.length < 2) return runnable[0];
    const now = Date.now();
    const usage: Usage = { state: 'on', agents: read([...new Set(runnable.map((c) => c.agent))]) };
    const room = (c: Candidate) => roomOf(usage, c);
    const available = runnable.filter((c) => room(c) !== 0);
    if (!available.length) return runnable[0];
    const pace = (c: Candidate) => urgencyOf(usage, c, now);
    const knownPace = available.filter((c) => pace(c) !== null);
    if (knownPace.length) {
      const most = Math.max(...knownPace.map((c) => pace(c) as number));
      return knownPace.find((c) => pace(c) === most) ?? available[0];
    }
    const known = available.filter((c) => room(c) !== null);
    if (!known.length) return available[0];
    const most = Math.max(...known.map((c) => room(c) as number));
    return known.find((c) => room(c) === most) ?? available[0];
  }
  const own = rowsOn(grades, agent, r.grade, routes).map((c) => candidate(r.effort ? withEffort(c, r.effort.low) : c));
  const all = [...own, ...r.candidates.filter((c) => c.agent !== agent && c.run)];
  const [first, ...others] = all.filter(runs);
  if (!first) return all.length ? null : undefined;
  if (!others.length) return first;
  const runnable = [first, ...others];
  const usage: Usage = { state: 'on', agents: read([...new Set(runnable.map((c) => c.agent))]) };
  const room = (c: Candidate) => roomOf(usage, c);
  const base = room(first);
  if (base === null) return first;
  const most = Math.max(base, ...others.flatMap((c) => room(c) ?? []));
  // An agent may serve another vendor's models, so an equal-room tie only leaves the session's agent for another model vendor.
  const vendorOf = (c: Candidate) => HOSTS[c.agent].vendor(c.model);
  return others.find((c) => c.agent !== agent && vendorOf(c) !== vendorOf(first) && room(c) === most) ?? runnable.find((c) => room(c) === most) ?? first;
}

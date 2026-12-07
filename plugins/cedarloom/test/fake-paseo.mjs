// A stand-in for the paseo CLI: the calls the adapter makes, with the --json output shapes of Paseo 0.20.0 (packages/cli/src/commands in
// getpaseo/paseo), its workspaces, agents and calls kept in the JSON file FAKE_PASEO_STATE. FAKE_PASEO_RUN_STATUS sets the status
// `agent run` prints (Paseo prints created when the first turn did not start); failWorkspaceArchive in the state fails `workspace archive`.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const file = process.env.FAKE_PASEO_STATE;
const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { next: 1, workspaces: {}, agents: {}, calls: [] };
const args = process.argv.slice(2).filter((a) => a !== '--json');
state.calls.push(args);
const option = (name) => args[args.indexOf(name) + 1];
const done = (out) => {
  writeFileSync(file, JSON.stringify(state));
  if (out) console.log(JSON.stringify(out, null, 2));
  process.exit(out ? 0 : 1);
};
const fail = (code, message) => {
  process.stderr.write(`${JSON.stringify({ error: { code, message } }, null, 2)}\n`);
  done(null);
};

const [noun, verb, target] = args;
if (noun === 'workspace' && verb === 'create') {
  const id = `ws${state.next++}`;
  state.workspaces[id] = { path: option('--path'), archived: false };
  done({ workspaceId: id, project: 'p', name: option('--title'), isolation: 'local', cwd: option('--path'), background: false });
} else if (noun === 'workspace' && verb === 'archive') {
  if (state.failWorkspaceArchive) fail('WORKSPACE_ARCHIVE_FAILED', 'Workspace archive failed');
  if (!state.workspaces[target]) fail('WORKSPACE_ARCHIVE_FAILED', `Workspace not found: ${target}`);
  state.workspaces[target].archived = true;
  for (const agent of Object.values(state.agents)) if (agent.workspace === target) agent.Archived = true;
  done({ workspaceId: target, status: 'archived', archivedAt: '2026-12-07T00:00:00.000Z', removedDirectory: false });
} else if (noun === 'agent' && verb === 'run') {
  process.stderr.write(`Using workspace ${option('--workspace')}\n`);
  const id = `agent${state.next++}`;
  state.agents[id] = { Id: id, Status: 'running', Archived: false, PendingPermissions: [], workspace: option('--workspace') };
  done({ agentId: id, status: process.env.FAKE_PASEO_RUN_STATUS ?? 'running', provider: 'claude', cwd: state.workspaces[option('--workspace')].path, title: option('--title') });
} else if (noun === 'agent' && verb === 'inspect') {
  if (!state.agents[target]) fail('AGENT_NOT_FOUND', `Agent not found: ${target}`);
  done(state.agents[target]);
} else if (noun === 'agent' && verb === 'archive') {
  const agent = state.agents[target];
  if (!agent) fail('AGENT_NOT_FOUND', `Agent not found: ${target}`);
  if (agent.Status === 'running' && !args.includes('--force')) fail('AGENT_RUNNING', 'Agent is running');
  Object.assign(agent, { Archived: true, Status: 'idle' });
  done({ agentId: target, status: 'archived', archivedAt: '2026-12-07T00:00:00.000Z' });
} else {
  fail('UNSUPPORTED', `the fake paseo does not support: ${args.join(' ')}`);
}

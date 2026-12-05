// A stand-in for the herdr CLI: the calls the adapter makes, with the output shapes of Herdr 0.9.5 (docs/next/api/herdr-api.schema.json in herdrdev/herdr), its panes kept in the JSON file FAKE_HERDR_STATE.
// With FAKE_HERDR_CLAUDE set, `agent prompt` runs that program detached in the pane's folder; the agent reads as working while it runs and as done after.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const file = process.env.FAKE_HERDR_STATE;
let state;
try { state = JSON.parse(readFileSync(file, 'utf8')); } catch { state = { next: 1, panes: [] }; }
const save = () => writeFileSync(file, JSON.stringify(state, null, 2));
const ok = (id, result) => console.log(JSON.stringify({ id, result }));
const fail = (id, code, message) => {
  console.error(JSON.stringify({ id, error: { code, message } }));
  process.exit(1);
};
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const paneInfo = ({ name, pid, prompt, argv, screen, ...pane }) => (pid && pane.agent_status === 'working' && !alive(pid) ? { ...pane, agent_status: 'done' } : pane);
const agentInfo = (pane) => ({ ...paneInfo(pane), name: pane.name, interactive_ready: true, launch_pending: false });

const [group, command, ...args] = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
switch (`${group} ${command}`) {
  case 'workspace create': {
    const n = state.next++;
    const ws = `w${n}`;
    const pane = { pane_id: `${ws}:p1`, terminal_id: `term_${n}`, workspace_id: ws, tab_id: `${ws}:t1`, focused: false, cwd: option('--cwd'), agent: null, agent_status: 'idle', revision: 0 };
    state.panes.push(pane);
    save();
    ok('cli:workspace:create', {
      type: 'workspace_created',
      workspace: { workspace_id: ws, number: n, label: option('--label'), focused: false, pane_count: 1, tab_count: 1, active_tab_id: pane.tab_id, agent_status: 'idle' },
      tab: { tab_id: pane.tab_id, workspace_id: ws, number: 1, label: '1', focused: false, pane_count: 1, agent_status: 'idle' },
      root_pane: paneInfo(pane),
    });
    break;
  }
  case 'agent start': {
    const pane = state.panes.find((p) => p.pane_id === option('--pane'));
    if (!pane) fail('cli:agent:start', 'agent_pane_not_found', `pane ${option('--pane')} not found`);
    if (option('--kind') !== 'claude') fail('cli:agent:start', 'unsupported_agent_kind', 'the fake starts claude only');
    const native = args.indexOf('--');
    Object.assign(pane, { agent: 'claude', name: args[0], agent_status: 'idle', argv: ['claude', ...(native < 0 ? [] : args.slice(native + 1))] });
    save();
    ok('cli:agent:start', { type: 'agent_started', agent: agentInfo(pane), argv: pane.argv });
    break;
  }
  case 'agent prompt': {
    const pane = state.panes.find((p) => p.name === args[0] && p.agent);
    if (!pane) fail('cli:agent:prompt', 'agent_not_found', `agent target ${args[0]} not found`);
    pane.prompt = args[1];
    if (process.env.FAKE_HERDR_CLAUDE) {
      const child = spawn(process.env.FAKE_HERDR_CLAUDE, [], { cwd: pane.cwd, detached: true, stdio: 'ignore' });
      pane.pid = child.pid;
      child.unref();
    }
    pane.agent_status = 'working';
    save();
    ok('cli:agent:prompt', { type: 'agent_prompted', agent: agentInfo(pane) });
    break;
  }
  case 'pane list':
    ok('cli:pane:list', { type: 'pane_list', panes: state.panes.map(paneInfo) });
    break;
  // Prints the pane's screen text, which a test sets as the pane's screen field, as Herdr's CLI prints it: plain text, not JSON.
  case 'pane read': {
    const pane = state.panes.find((p) => p.pane_id === args[0]);
    if (!pane) fail('cli:pane:read', 'pane_not_found', `pane ${args[0]} not found`);
    process.stdout.write(`${pane.screen ?? ''}\n`);
    break;
  }
  case 'pane close': {
    const pane = state.panes.find((p) => p.pane_id === args[0]);
    if (!pane) fail('cli:pane:close', 'pane_not_found', `pane ${args[0]} not found`);
    if (pane.pid && alive(pane.pid)) process.kill(pane.pid, 'SIGTERM');
    state.panes = state.panes.filter((p) => p !== pane);
    save();
    ok('cli:pane:close', { type: 'ok' });
    break;
  }
  case 'workspace close': {
    const closing = state.panes.filter((p) => p.workspace_id === args[0]);
    if (!closing.length) fail('cli:workspace:close', 'workspace_not_found', `workspace ${args[0]} not found`);
    for (const p of closing) if (p.pid && alive(p.pid)) process.kill(p.pid, 'SIGTERM');
    state.panes = state.panes.filter((p) => p.workspace_id !== args[0]);
    save();
    ok('cli:workspace:close', { type: 'ok' });
    break;
  }
  default:
    console.error(`the fake herdr does not support: ${process.argv.slice(2).join(' ')}`);
    process.exit(2);
}

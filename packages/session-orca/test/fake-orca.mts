// A stand-in for the orca CLI, in the reply shapes of Orca 1.4.287: worktree create adds a real git worktree, worktree show finds one by its path, agent launch the worker's terminal, repo show knows the repositories repo add added, agent list and terminal list print the rows of the state file in $FAKE_ORCA, and every call is logged there.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// The state file: what the lists print, the worktree made or found last, each terminal's screen or read error (null: the terminal is
// gone), whether an agent launch fails, and every call.
export type FakeTerminal = { handle: string; tabId: string; leafId: string; worktreeId: string; worktreePath: string | undefined; title: string | undefined; connected: boolean; agentIdentity?: string | undefined; lastOutputAt?: number };
export type FakeAgent = { state: string; paneKey: string; [field: string]: string | number | null };
export type FakeState = { repos: string[]; agents: FakeAgent[]; terminals: FakeTerminal[]; log: string[][]; worktree?: { repo?: string; path: string; branch?: string }; terminalOutput?: Record<string, string[] | string | null>; launchFails?: boolean };

// Orca's kind of an agent it started in one of its terminals.
const ORCA_TERMINAL = 'terminal';

// It serves only when run as the program with arguments: node --test on the plugin's folder loads every file below test/, this one
// too, alone or in the runner's own process. A call without FAKE_ORCA fails on reading it.
if (process.argv[1] === import.meta.filename && process.argv.length > 2) serve(process.env['FAKE_ORCA'] ?? '');

function serve(file: string) {
  const state = JSON.parse(readFileSync(file, 'utf8')) as FakeState;
  const args = process.argv.slice(2);
  state.log.push(args);
  const flag = (name: string) => {
    const given = args.find((a) => a.startsWith(`--${name}=`));
    if (given === undefined) throw new Error(`fake orca: ${args.join(' ')}: no --${name}`);
    return given.slice(name.length + 3);
  };
  const reply = (result: object) => {
    writeFileSync(file, JSON.stringify(state));
    console.log(JSON.stringify({ id: 'fake', ok: true, result, _meta: { runtimeId: 'fake' } }, null, 2));
  };
  const fail = (code: string) => {
    writeFileSync(file, JSON.stringify(state));
    console.log(JSON.stringify({ id: 'fake', ok: false, error: { code, message: code } }));
    process.exitCode = 1;
  };
  const repoId = 'd45944a2-94fa-4189-8ad9-a135d14220a4';
  const hostScope = { hostIds: ['local'], omittedHostIds: [] };

  switch (args.slice(0, 2).join(' ')) {
    case 'worktree create': {
      const repo = flag('repo').slice('path:'.length);
      const path = join(dirname(file), 'workspaces', flag('name'));
      execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '-b', flag('name'), path, flag('base-branch')]);
      state.worktree = { repo, path, branch: flag('name') };
      state.terminals = [];
      reply({ worktree: { id: `${repoId}::${path}`, repoId, path, branch: `refs/heads/${flag('name')}`, baseRef: flag('base-branch'), isMainWorktree: false }, lineage: null });
      break;
    }
    case 'worktree show': {
      const path = flag('worktree').slice('path:'.length);
      state.worktree = { path };
      reply({ worktree: { id: `${repoId}::${path}`, repoId, path, branch: null, isMainWorktree: false } });
      break;
    }
    case 'agent launch': {
      if (state.launchFails) { fail('launch_failed'); break; }
      const worktreeId = flag('worktree').slice('id:'.length);
      state.terminals = [{ handle: 'term_bb156068', tabId: 'ce762b9f', leafId: 'ee50f848', worktreeId, worktreePath: state.worktree?.path, title: flag('agent'), connected: true, agentIdentity: flag('agent') }];
      state.agents = state.agents.filter((a) => a.paneKey !== 'ce762b9f:ee50f848');
      if (state.terminalOutput) delete state.terminalOutput['term_bb156068'];
      reply({
        outcome: { kind: ORCA_TERMINAL, handle: 'term_bb156068', paneKey: 'ce762b9f:ee50f848' },
        worktreeId,
        receipt: { mode: 'terminal', preferred: 'terminal', reason: 'requested', detail: 'Started a terminal agent, as requested.' },
        prompt: { delivery: 'submit', outcome: 'handed-to-terminal' },
        operationId: '1796470461734-0d377626',
      });
      break;
    }
    case 'repo show':
      if (state.repos.includes(flag('repo').slice('path:'.length))) reply({ repo: { id: repoId, path: flag('repo').slice('path:'.length), kind: 'git' } });
      else fail('repo_not_found');
      break;
    case 'repo add':
      state.repos.push(flag('path'));
      reply({ repo: { id: repoId, path: flag('path'), kind: 'git' } });
      break;
    case 'agent list':
      reply({ agents: state.agents, truncated: false, hostScope });
      break;
    case 'terminal list':
      reply({ terminals: state.terminals, hostScope, totalCount: state.terminals.length, truncated: false });
      break;
    case 'terminal read': {
      const handle = flag('terminal');
      const found = state.terminals.find((t) => t.handle === handle);
      if (!found) { fail('selector_not_found'); break; }
      const entry = state.terminalOutput?.[handle];
      if (entry === null) { fail('selector_not_found'); break; }
      if (typeof entry === 'string') { fail(entry); break; }
      const tail = entry ?? [];
      reply({ terminal: { handle, status: 'running', tail, truncated: false, limited: false, oldestCursor: '0', nextCursor: '0', latestCursor: '0', returnedLineCount: tail.length, source: args.includes('--screen') ? 'screen' : 'stream' } });
      break;
    }
    case 'terminal send':
      reply({ accepted: true });
      break;
    case 'terminal close':
      state.terminals = state.terminals.filter((t) => `--terminal=${t.handle}` !== args[2]);
      state.agents = [];
      reply({ closed: 1, stopped: 1 });
      break;
    case 'worktree rm': {
      const { repo, path, branch } = state.worktree ?? {};
      if (!repo || !path || !branch) throw new Error('fake orca: worktree rm of no worktree it created');
      execFileSync('git', ['-C', repo, 'worktree', 'remove', path]);
      execFileSync('git', ['-C', repo, 'branch', '-D', branch], { stdio: 'ignore' });
      reply({ removed: true });
      break;
    }
    default:
      fail('invalid_argument');
  }
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { antigravityAgent, geminiAgent, hostHooks } from './hosts.mjs';

const R = '${CLAUDE_PLUGIN_ROOT}';
const claude = {
  hooks: {
    SessionStart: [{ matcher: 'startup|clear|compact', hooks: [{ type: 'command', command: 'node', args: [`${R}/hooks/working-rules.mjs`] }, { type: 'command', command: 'node', args: [`${R}/hooks/ask/ask.mjs`] }] }],
    UserPromptExpansion: [{ matcher: '^cedarloom:away$', hooks: [{ type: 'command', command: 'node', args: [`${R}/hooks/ask/ask.mjs`] }] }],
    PreToolUse: [
      { matcher: 'AskUserQuestion|EnterPlanMode', hooks: [{ type: 'command', command: 'node', args: [`${R}/hooks/ask/ask.mjs`] }] },
      { matcher: 'Bash|Monitor|PowerShell', hooks: [{ type: 'command', command: 'node', args: [`${R}/hooks/github-guard/github-guard.mts`] }] },
    ],
  },
};

test('hosts: each host gets the ported scripts under its own events, sources and shell tool', () => {
  assert.deepEqual(hostHooks(claude, 'gemini'), {
    hooks: {
      SessionStart: ['startup', 'clear'].map((matcher) => ({ matcher, hooks: [{ type: 'command', command: 'node "${extensionPath}/hooks/working-rules.mjs"' }] })),
      BeforeTool: [{ matcher: 'run_shell_command', hooks: [{ type: 'command', command: 'node "${extensionPath}/hooks/github-guard/github-guard.mts"' }] }],
    },
  });
  assert.deepEqual(hostHooks(claude, 'codex'), {
    hooks: {
      SessionStart: [{ matcher: 'startup|clear|compact', hooks: [{ type: 'command', command: 'node "$PLUGIN_ROOT/hooks/working-rules.mjs"', additionalContextLimit: 4000 }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "$PLUGIN_ROOT/hooks/github-guard/github-guard.mts"' }] }],
    },
  });
  assert.deepEqual(hostHooks(claude, 'antigravity'), {
    hooks: {
      SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'node hooks/antigravity.mts hooks/working-rules.mjs' }] }],
      PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: 'node hooks/antigravity.mts hooks/github-guard/github-guard.mts' }] }],
    },
  });
});

test('hosts: a Gemini CLI agent names Gemini tools and the build folder', () => {
  const agent = geminiAgent(`---\nname: gather\ndescription: "Looks things up."\ntools: Read, Bash, Agent\nmodel: sonnet\n---\n\nRead [x](${R}/rules/x.md).\n`, '/home/u/cedarloom-gemini');
  assert.equal(agent, '---\nname: gather\ndescription: "Looks things up."\nkind: local\ntools:\n  - read_file\n  - run_shell_command\n---\n\nRead [x](/home/u/cedarloom-gemini/rules/x.md).\n');
  assert.throws(() => geminiAgent('---\nname: a\ndescription: "x"\ntools: Teleport\n---\n', '/x'), /no Gemini CLI tool for Teleport/);
});

test('hosts: an Antigravity agent is a cedarloom- subagent with Antigravity tools and the plugin folder', () => {
  const agent = antigravityAgent(`---\nname: research\ndescription: "Looks things up."\ntools: Read, Grep, Bash, WebFetch, WebSearch, Skill\n---\n\nRead [x](${R}/rules/x.md).\n`, '/home/u/plugins/cedarloom/');
  assert.equal(agent, '---\nname: cedarloom-research\ndescription: "Looks things up."\nsubagent: true\nmainAgent: false\ntools: [read_file, run_command, manage_task, search_web]\n---\n\nRead [x](/home/u/plugins/cedarloom/rules/x.md).\n');
});

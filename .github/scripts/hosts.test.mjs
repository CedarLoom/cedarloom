import assert from 'node:assert/strict';
import { test } from 'node:test';
import { antigravityAgent, hostHooks } from './hosts.mjs';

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

test('hosts: an Antigravity agent is a cedarloom- subagent with Antigravity tools and the plugin folder', () => {
  const agent = antigravityAgent(`---\nname: research\ndescription: "Looks things up."\ntools: Read, Grep, Bash, WebFetch, WebSearch, Skill\n---\n\nRead [x](${R}/rules/x.md).\n`, '/home/u/plugins/cedarloom/');
  assert.equal(agent, '---\nname: cedarloom-research\ndescription: "Looks things up."\nsubagent: true\nmainAgent: false\ntools: [read_file, run_command, manage_task, search_web]\n---\n\nRead [x](/home/u/plugins/cedarloom/rules/x.md).\n');
});

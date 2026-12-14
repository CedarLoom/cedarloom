import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hits } from './host-text.mjs';

test('host text: a host loading another host\'s tool or command is a hit, its own names are not', () => {
  const texts = { claude: 'Ask with AskUserQuestion; type /cedarloom:setup.', codex: 'Type $cedarloom:setup, then use AskUserQuestion.', antigravity: 'The tool is ask_question.', opencode: 'Load @cedarloom-setup; read with search_web.' };
  assert.deepEqual(hits((host) => [[`providers/agent/${host}-notes.md`, texts[host]]]), [
    'codex loads providers/agent/codex-notes.md: AskUserQuestion of claude',
    'opencode loads providers/agent/opencode-notes.md: search_web of antigravity',
  ]);
});

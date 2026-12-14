import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hits } from './host-text.mjs';

test('host text: a host loading another host\'s tool or command is a hit, its own names are not', () => {
  const texts = { claude: 'Ask with AskUserQuestion; type /cedarloom:setup.', codex: 'Type $cedarloom:setup, then use AskUserQuestion.', antigravity: 'The tool is ask_question.', opencode: 'Load @cedarloom-setup; read with search_web.' };
  assert.deepEqual(hits((host) => [[`hosts/${host}.md`, texts[host]]]), [
    'codex loads hosts/codex.md: AskUserQuestion of claude',
    'opencode loads hosts/opencode.md: search_web of antigravity',
  ]);
});

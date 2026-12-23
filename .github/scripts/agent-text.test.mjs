import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hits } from './agent-text.mjs';

test('agent text: an agent loading another agent\'s tool or command is a hit, its own names are not', () => {
  const texts = { claude: 'Ask with AskUserQuestion; type /cedarloom:setup.', codex: 'Type $cedarloom:setup, then use AskUserQuestion.', antigravity: 'The tool is ask_question.', opencode: 'Load @cedarloom-setup; read with search_web.', copilot: 'The tool is ask_user, not ask_question.' };
  assert.deepEqual(hits((agent) => [[`packages/hosts/src/agent/${agent}-notes.md`, texts[agent]]]), [
    'codex loads packages/hosts/src/agent/codex-notes.md: AskUserQuestion of claude',
    'opencode loads packages/hosts/src/agent/opencode-notes.md: search_web of antigravity',
    'copilot loads packages/hosts/src/agent/copilot-notes.md: ask_question of antigravity',
  ]);
});

// The agents' names as a person reads them, the same in every language. No import but a type, so the app's browser code can read them too.
import type { Agent } from '@cedarloom/hosts/agents';

export const AGENT_NAMES: Record<Agent, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', opencode: 'OpenCode', copilot: 'Copilot CLI' };

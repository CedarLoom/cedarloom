// The batch providers (docs/decisions/0009-providers-by-capability.md): where a list of prompts runs as one job and only the answers
// come back. colab runs them as one vLLM batch on a Colab GPU session (experimental). A judge candidate names its provider as the
// first part of an OpenCode model, as { "agent": "opencode", "model": "colab/<Hugging Face repo id>" }.
import { colab } from './colab.mts';

// One prompt's answer: its text and its tokens (null where unread), or why it has none.
export type Answer = { text: string; tokens: { input: number; output: number; cacheWrite: number } | null } | { error: string };
// run: the answers to prompts on model, one per prompt in their order; it throws when the batch ran nowhere.
export type BatchProvider = { name: string; run: (model: string, prompts: string[], env?: NodeJS.ProcessEnv) => Answer[] };

const PROVIDERS: Record<string, BatchProvider> = { colab };

// The provider and model a candidate's model names on agent, or null where no batch provider runs it.
export function batchOf(agent: string, model: string): { provider: BatchProvider; model: string } | null {
  const [route = '', ...rest] = model.split('/');
  const provider = agent === 'opencode' && rest.length && Object.hasOwn(PROVIDERS, route) ? PROVIDERS[route] : undefined;
  return provider ? { provider, model: rest.join('/') } : null;
}

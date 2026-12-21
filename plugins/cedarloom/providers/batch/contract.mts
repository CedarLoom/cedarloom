// The batch providers (docs/decisions/0009-providers-by-capability.md): where a list of prompts runs as one job and only the answers
// come back. colab runs them as one vLLM batch on a Colab GPU session (experimental). A judge candidate names its provider as the
// first part of an OpenCode model, as { "agent": "opencode", "model": "colab/<Hugging Face repo id>" }, or an approved extension's
// batch provider as its first two, as "<extension id>/<provider>/<Hugging Face repo id>" (extension.mts).
import { colab } from './colab.mts';
import { extensionBatch } from './extension.mts';

// One prompt's answer: its text and its tokens (null where unread), or why it has none.
export type Answer = { text: string; tokens: { input: number; output: number; cacheWrite: number } | null } | { error: string };
// run: the answers to prompts on model, one per prompt in their order; it throws when the batch ran nowhere.
export type BatchProvider = { name: string; run: (model: string, prompts: string[], env?: NodeJS.ProcessEnv) => Answer[] };

const PROVIDERS: Record<string, BatchProvider> = { colab };

// The provider and model a candidate's model names on agent, or null where no batch provider runs it.
export function batchOf(agent: string, model: string): { provider: BatchProvider; model: string } | null {
  if (agent !== 'opencode') return null;
  const parts = model.split('/');
  // An extension's <extension id>/<provider>/<org>/<repo>, which extensions/batch.mts checks, or a built-in's <provider>/<org>/<repo>.
  if (parts.length === 4) return { provider: extensionBatch(`${parts[0]}/${parts[1]}`), model: `${parts[2]}/${parts[3]}` };
  const [route = '', ...rest] = parts;
  const provider = rest.length && Object.hasOwn(PROVIDERS, route) ? PROVIDERS[route] : undefined;
  return provider ? { provider, model: rest.join('/') } : null;
}

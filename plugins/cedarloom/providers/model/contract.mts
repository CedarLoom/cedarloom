// The model providers (docs/decisions/0009-providers-by-capability.md): one serving route of the open-weight models each, which
// OpenCode runs (docs/providers/models.md). The grade table names an open model by its Hugging Face repo id; a route maps it to its
// own model id, and OpenCode runs it as <provider name>/<id>. MODEL_PROVIDERS lists the routes in the order a pick tries them:
// OpenRouter first, then the makers' APIs, then a self-hosted OpenAI-compatible endpoint. Every one is experimental: untested live.
// hosted.mts beside them builds a hosted API's provider; run.mts is their command.
import { alibaba } from './alibaba.mts';
import { deepseek } from './deepseek.mts';
import { minimax } from './minimax.mts';
import { mistral } from './mistral.mts';
import { moonshotai } from './moonshotai.mts';
import { openaiCompatible } from './openai-compatible.mts';
import { openrouter } from './openrouter.mts';
import { zai } from './zai.mts';

export type Env = Record<string, string | undefined>;
// name: OpenCode's provider id. endpoint: the route's OpenAI-compatible base URL, where GET <baseUrl>/models answers, and the
// credential's value; null where this machine configures none. ids: the route's model id by grade table name, or 'any' for a route
// that serves each model under that name. listed: the route serves only the ids its GET /models answer lists, as a self-hosted
// server does.
export type ModelProvider = {
  name: string;
  experimental: true;
  endpoint: (env: Env) => { baseUrl: string; key?: string } | null;
  ids: Record<string, string> | 'any';
  listed?: true;
};

export const MODEL_PROVIDERS: ModelProvider[] = [openrouter, deepseek, moonshotai, zai, minimax, alibaba, mistral, openaiCompatible];

// Each answer within PROBE_MS.
const PROBE_MS = 5_000;

// Whether provider's endpoint takes id now: it answers GET /models with a status other than 401 or 403, and a listed route's answer
// lists id. A route that answers no request, or refuses the credential, is unavailable. Never throws.
async function serves(endpoint: { baseUrl: string; key?: string }, id: string, listed: boolean, fetcher: typeof fetch): Promise<boolean> {
  try {
    const answer = await fetcher(`${endpoint.baseUrl.replace(/\/+$/, '')}/models`, { headers: endpoint.key ? { authorization: `Bearer ${endpoint.key}` } : {}, signal: AbortSignal.timeout(PROBE_MS) });
    if (answer.status === 401 || answer.status === 403) return false;
    if (!listed) return true;
    const body = answer.ok ? (await answer.json()) as { data?: { id?: unknown }[] } : null;
    return Array.isArray(body?.data) && body.data.some((m) => m?.id === id);
  } catch {
    return false;
  }
}

// The OpenCode model of each grade table name: its first route that is configured, serves it and answers, as <provider>/<id>; null
// where none does, so a pick treats the model as absent. Each route's endpoint answers once per name.
export async function routes(models: string[], env: Env, providers: ModelProvider[] = MODEL_PROVIDERS, fetcher: typeof fetch = fetch): Promise<Record<string, string | null>> {
  const found = await Promise.all(models.map(async (model) => {
    for (const p of providers) {
      const id = p.ids === 'any' ? model : p.ids[model];
      const endpoint = id === undefined ? null : p.endpoint(env);
      if (id !== undefined && endpoint && (await serves(endpoint, id, p.listed === true, fetcher))) return [model, `${p.name}/${id}`] as const;
    }
    return [model, null] as const;
  }));
  return Object.fromEntries(found);
}

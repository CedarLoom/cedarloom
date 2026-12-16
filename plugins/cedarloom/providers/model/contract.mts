// The model providers (docs/decisions/0009-providers-by-capability.md): one serving route of the open-weight models each, which
// OpenCode runs (docs/providers/models.md). The grade table names an open model by its Hugging Face repo id; a route maps it to its
// own model id, and OpenCode runs it as <provider name>/<id>. MODEL_PROVIDERS lists the routes in the order a pick tries them:
// OpenRouter first, then the makers' APIs, then a self-hosted OpenAI-compatible endpoint. Every one is experimental: kept against the
// vendors' documentation, untested live (docs/providers/models.md).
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
// name: OpenCode's provider id. endpoint: the route's OpenAI-compatible base URL and the credential's value; null where this machine
// configures none. ids: the route's model id by grade table name, or 'any' for a route that serves each model under that name. probe:
// the path below the base URL whose answer shows the route takes the credential, /models where unset. listed: the route serves only
// the ids its GET /models answer lists, as a self-hosted server does.
export type ModelProvider = {
  name: string;
  endpoint: (env: Env) => { baseUrl: string; key?: string } | null;
  ids: Record<string, string> | 'any';
  probe?: string;
  listed?: true;
};

export const MODEL_PROVIDERS: ModelProvider[] = [openrouter, deepseek, moonshotai, zai, minimax, alibaba, mistral, openaiCompatible];

// Each answer within PROBE_MS.
const PROBE_MS = 5_000;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

const idOf = (p: ModelProvider, model: string) => (p.ids === 'any' ? model : p.ids[model]);

// What a route takes now: true where its probe answers 2xx, and for a listed route the ids its GET /models answer lists; false where
// it answers no request or any other status, such as a refused credential, a rate limit or an outage. Sends credentials only over
// https:// or loopback http://, and follows no redirect. Never throws.
async function takes(p: ModelProvider, endpoint: { baseUrl: string; key?: string }, fetcher: typeof fetch): Promise<boolean | Set<unknown>> {
  try {
    const target = new URL(endpoint.baseUrl);
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return false;
    if ((endpoint.key || target.username || target.password) && target.protocol !== 'https:' && !LOOPBACK.has(target.hostname)) return false;
    target.pathname = `${target.pathname.replace(/\/+$/, '')}${p.listed ? '/models' : (p.probe ?? '/models')}`;
    const answer = await fetcher(target.href, { headers: endpoint.key ? { authorization: `Bearer ${endpoint.key}` } : {}, redirect: 'error', signal: AbortSignal.timeout(PROBE_MS) });
    if (!answer.ok) return false;
    if (!p.listed) return true;
    const body = (await answer.json()) as { data?: { id?: unknown }[] };
    return new Set(Array.isArray(body.data) ? body.data.map((m) => m?.id) : []);
  } catch {
    return false;
  }
}

// The OpenCode model of each grade table name: its first route that is configured, serves it and takes the credential now, as
// <provider>/<id>; null where none does, so a pick treats the model as absent. Each configured route that serves one of the models is
// asked once, all of them in parallel.
export async function routes(models: string[], env: Env, providers: ModelProvider[] = MODEL_PROVIDERS, fetcher: typeof fetch = fetch): Promise<Record<string, string | null>> {
  const live = await Promise.all(providers.map((p) => {
    const endpoint = p.endpoint(env);
    return endpoint && models.some((m) => idOf(p, m) !== undefined) ? takes(p, endpoint, fetcher) : Promise.resolve(false);
  }));
  return Object.fromEntries(models.map((model) => {
    const at = providers.findIndex((p, i) => {
      const id = idOf(p, model), took = live[i];
      return id !== undefined && (took === true || (took instanceof Set && took.has(id)));
    });
    const p = providers[at];
    return [model, p ? `${p.name}/${idOf(p, model)}` : null];
  }));
}

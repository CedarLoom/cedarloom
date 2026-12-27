import { alibaba } from "./alibaba.mjs";
import { deepseek } from "./deepseek.mjs";
import { minimax } from "./minimax.mjs";
import { mistral } from "./mistral.mjs";
import { moonshotai } from "./moonshotai.mjs";
import { openaiCompatible } from "./openai-compatible.mjs";
import { openrouter } from "./openrouter.mjs";
import { zai } from "./zai.mjs";
const MODEL_PROVIDERS = [openrouter, deepseek, moonshotai, zai, minimax, alibaba, mistral, openaiCompatible];
const PROBE_MS = 5e3;
const LOOPBACK = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]"]);
const idOf = (p, model) => p.ids === "any" ? model : p.ids[model];
async function takes(p, endpoint, fetcher) {
  try {
    const target = new URL(endpoint.baseUrl);
    if (target.protocol !== "https:" && target.protocol !== "http:") return false;
    if ((endpoint.key || target.username || target.password) && target.protocol !== "https:" && !LOOPBACK.has(target.hostname)) return false;
    target.pathname = `${target.pathname.replace(/\/+$/, "")}${p.listed ? "/models" : p.probe ?? "/models"}`;
    const answer = await fetcher(target.href, { headers: endpoint.key ? { authorization: `Bearer ${endpoint.key}` } : {}, redirect: "error", signal: AbortSignal.timeout(PROBE_MS) });
    if (!answer.ok) return false;
    if (!p.listed) return true;
    const body = await answer.json();
    return new Set(Array.isArray(body.data) ? body.data.map((m) => m?.id) : []);
  } catch {
    return false;
  }
}
async function routes(models, env, providers = MODEL_PROVIDERS, fetcher = fetch) {
  const live = await Promise.all(providers.map((p) => {
    const endpoint = p.endpoint(env);
    return endpoint && models.some((m) => idOf(p, m) !== void 0) ? takes(p, endpoint, fetcher) : Promise.resolve(false);
  }));
  return Object.fromEntries(models.map((model) => {
    const at = providers.findIndex((p2, i) => {
      const id = idOf(p2, model), took = live[i];
      return id !== void 0 && (took === true || took instanceof Set && took.has(id));
    });
    const p = providers[at];
    return [model, p ? `${p.name}/${idOf(p, model)}` : null];
  }));
}
export {
  MODEL_PROVIDERS,
  routes
};

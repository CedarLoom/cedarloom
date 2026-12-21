import { colab } from "./colab.mjs";
import { declaresBatch, extensionBatch } from "./extension.mjs";
const PROVIDERS = { colab };
function batchOf(agent, model, env = process.env) {
  if (agent !== "opencode") return null;
  const parts = model.split("/");
  if (parts.length === 4) {
    const [id = "", name = "", org = "", repo = ""] = parts;
    return declaresBatch(id, name, env) ? { provider: extensionBatch(`${id}/${name}`), model: `${org}/${repo}` } : null;
  }
  const [route = "", ...rest] = parts;
  const provider = rest.length && Object.hasOwn(PROVIDERS, route) ? PROVIDERS[route] : void 0;
  return provider ? { provider, model: rest.join("/") } : null;
}
export {
  batchOf
};

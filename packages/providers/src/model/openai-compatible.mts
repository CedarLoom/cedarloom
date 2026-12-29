// The OpenAI-compatible model provider: a server of the user's own, such as vLLM, SGLang or llama.cpp on this machine or another,
// at OPENAI_COMPATIBLE_BASE_URL, with OPENAI_COMPATIBLE_API_KEY where it takes one. It serves each model under its Hugging Face repo
// id, vLLM's default name. OpenCode runs it as a custom provider of that name
// (docs/providers/models.md).
import { MODEL_ENV, type ModelProvider } from '@cedarloom/contracts/model';

const { key, baseUrl } = MODEL_ENV['openai-compatible'];

export const openaiCompatible: ModelProvider = {
  name: 'openai-compatible',
  endpoint: (env) => (env[baseUrl] ? { baseUrl: env[baseUrl], ...(env[key] ? { key: env[key] } : {}) } : null),
  ids: 'any',
};

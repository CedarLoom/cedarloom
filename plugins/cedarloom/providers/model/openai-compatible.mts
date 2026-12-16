// The OpenAI-compatible model provider: a server of the user's own, such as vLLM, SGLang or llama.cpp on this machine or a Colab VM,
// at OPENAI_COMPATIBLE_BASE_URL, with OPENAI_COMPATIBLE_API_KEY where it takes one. It serves each model under its Hugging Face repo
// id, vLLM's default name, and only the ones its GET /models lists. OpenCode runs it as a custom provider of that name
// (docs/providers/models.md).
import type { ModelProvider } from './contract.mts';

export const openaiCompatible: ModelProvider = {
  name: 'openai-compatible',
  experimental: true,
  endpoint: (env) => (env['OPENAI_COMPATIBLE_BASE_URL'] ? { baseUrl: env['OPENAI_COMPATIBLE_BASE_URL'], ...(env['OPENAI_COMPATIBLE_API_KEY'] ? { key: env['OPENAI_COMPATIBLE_API_KEY'] } : {}) } : null),
  ids: 'any',
  listed: true,
};

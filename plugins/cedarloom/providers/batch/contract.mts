// The batch providers (docs/decisions/0009-providers-by-capability.md): where a list of prompts runs as one job and only the answers
// come back. colab runs them as one vLLM batch on a Colab GPU session (experimental). A judge candidate names its provider as the
// first part of an OpenCode model, as { "agent": "opencode", "model": "colab/<Hugging Face repo id>" }, or an approved extension's
// batch provider as its first two, as "<extension id>/<provider>/<Hugging Face repo id>" (extension.mts). registry.mts
// finds the provider a model names.

// One prompt's answer: its text and its tokens (null where unread), or why it has none.
export type Answer = { text: string; tokens: { input: number; output: number; cacheWrite: number } | null } | { error: string };
// run: the answers to prompts on model, one per prompt in their order; it throws when the batch ran nowhere.
export type BatchProvider = { name: string; run: (model: string, prompts: string[], env?: NodeJS.ProcessEnv) => Answer[] };

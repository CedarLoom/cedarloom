// The batch providers (docs/decisions/0009-providers-by-capability.md): where a list of prompts runs as one job and only the answers
// come back. Each is an approved extension's (packages/providers/src/batch/extension.mts): a judge candidate names it by the first two
// parts of an OpenCode model, as { "agent": "opencode", "model": "<extension id>/<provider>/<Hugging Face repo id>" }.
// packages/providers/src/batch/registry.mts finds the provider a model names.

// One prompt's answer: its text and its tokens (null where unread), or why it has none.
export type Answer = { text: string; tokens: { input: number; output: number; cacheWrite: number } | null } | { error: string };
// run: the answers to prompts on model, one per prompt in their order; it throws when the batch ran nowhere.
export type BatchProvider = { name: string; run: (model: string, prompts: string[], env?: NodeJS.ProcessEnv) => Answer[] };

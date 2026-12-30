// The model providers (docs/decisions/0009-providers-by-capability.md): one serving route of the open-weight models each, which
// OpenCode runs (docs/providers/models.md). The grade table names an open model by its Hugging Face repo id; a route maps it to its
// own model id, and OpenCode runs it as <provider name>/<id>. packages/providers/src/model/registry.mts lists the routes and finds the
// one a model runs on. Every one but openai-compatible is experimental: kept against the vendors' documentation,
// untested live (docs/providers/models.md).
// packages/providers/src/model/hosted.mts builds a hosted API's provider; packages/providers/src/model/run.mts is their command.

import type { Secret } from './session.mts';

export type Env = Record<string, string | undefined>;
// name: OpenCode's provider id. endpoint: the route's OpenAI-compatible base URL and the credential's value; null where this machine
// configures none. ids: the route's model id by grade table name, or 'any' for a route that serves each model under that name; it runs
// only the ones its GET /models answer lists. probe: the path below the base URL that shows the route takes the credential too, where
// GET /models answers without one.
export type ModelProvider = {
  name: string;
  endpoint: (env: Env) => { baseUrl: string; key?: string } | null;
  ids: Record<string, string> | 'any';
  probe?: string;
};

// The variables each route is configured by, by its name: the key's, and for an endpoint of the user's own its address's. OpenCode reads
// the same ones. The user config's workers.models names each key by reference, for the watcher, whose service gets no such variable.
export const MODEL_ENV = {
  openrouter: { key: 'OPENROUTER_API_KEY' },
  deepseek: { key: 'DEEPSEEK_API_KEY' },
  moonshotai: { key: 'MOONSHOT_API_KEY' },
  zai: { key: 'ZHIPU_API_KEY' },
  minimax: { key: 'MINIMAX_API_KEY' },
  alibaba: { key: 'DASHSCOPE_API_KEY' },
  mistral: { key: 'MISTRAL_API_KEY' },
  'openai-compatible': { key: 'OPENAI_COMPATIBLE_API_KEY', baseUrl: 'OPENAI_COMPATIBLE_BASE_URL' },
} as const satisfies Record<string, { key: string; baseUrl?: string }>;
export type ModelRoute = keyof typeof MODEL_ENV;
// What the user config's workers.models names for a route: its key's file or command, and an own endpoint's address, with or without a key.
export type ModelSource = Secret | { baseUrl: string } | ({ baseUrl: string } & Secret);
// What a configured route does with the open models asked about: those it serves by their grade table names, those it maps but does not
// list, by its own ids (lacks), and why it takes none.
export type RouteState = { name: string; serves: string[]; lacks: string[]; why?: string };

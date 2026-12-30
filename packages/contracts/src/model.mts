// The model providers (docs/decisions/0009-providers-by-capability.md): one serving route of the open-weight models each, which
// OpenCode runs (docs/providers/models.md). The grade table names an open model by its Hugging Face repo id; a route maps it to its
// own model id, and OpenCode runs it as <provider name>/<id>. packages/providers/src/model/registry.mts lists the routes and finds the
// one a model runs on. Every one but openai-compatible is experimental: kept against the vendors' documentation,
// untested live (docs/providers/models.md).
// packages/providers/src/model/hosted.mts builds a hosted API's provider; packages/providers/src/model/run.mts is their command.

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

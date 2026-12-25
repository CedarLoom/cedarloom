// The built-in owner-only paths: the files whose change the watcher never merges unless the row of their kind (autonomy.actions.<kind>) passes it,
// in six kinds. Each kind is one action row and one entry of the ownerPaths setting, whose allow list takes built-in entries out of the
// kind and whose block list adds entries to it. This table is the one owner of the list: the watcher's policy, the config schema, the
// docs (docs/watcher/follow-ups.md#sensitive-paths) and the tests read it. A path entry holds the path and what is under it; a name holds
// at any depth, as a path segment; containers: also the container and lefthook files, by their file names, at any depth.
export const OWNER_KIND_NAMES = ['ciPaths', 'hookPaths', 'gatePaths', 'trustPaths', 'providerPaths', 'supplyChainPaths'] as const;
export type OwnerKind = (typeof OWNER_KIND_NAMES)[number];
// The config's block paths of every kind: paths that count as sensitive wherever the built-in list does, such as for a pull request's risk class.
export const blockedPaths = (ownerPaths: Record<OwnerKind, { block: string[] }>): string[] => OWNER_KIND_NAMES.flatMap((kind) => ownerPaths[kind].block);
type Kind = { paths: string[]; names: string[]; containers: boolean };
export const OWNER_KINDS: Record<OwnerKind, Kind> = {
  // What runs in CI with its secrets: the workflows and actions of every host, Copilot's custom agents (whose MCP servers run there) and the pipeline files.
  ciPaths: { paths: ['.github/workflows', '.github/actions', '.github/agents', '.gitlab-ci.yml', '.gitlab', '.gitea/workflows', '.gitea/actions', '.forgejo/workflows', '.forgejo/actions', 'azure-pipelines.yml', 'azure-pipelines.yaml', '.azuredevops'], names: [], containers: false },
  // What runs commands on the host or steers a session: orca.yaml, agent settings, skills and subagents (hooks and shell lines in their front matter), OpenCode's plugins and config, Copilot CLI's hooks, settings, MCP and language servers, extensions and skills, Gemini CLI's settings, Antigravity's hooks, MCP servers, editor tasks, git hooks, dev containers and container files, at any depth.
  hookPaths: { paths: ['orca.yaml', '.github/hooks', '.github/copilot', '.github/mcp.json', '.github/lsp.json', '.github/extensions', '.github/skills'], names: ['.claude', '.copilot', '.opencode', 'opencode.json', 'opencode.jsonc', '.gemini', '.agents', '.mcp.json', '.codex', '.cursor', '.vscode', '.husky', '.githooks', '.pre-commit-config.yaml', '.devcontainer', '.devcontainer.json'], containers: true },
  // The code of a merge gate and a guard, which a repository that holds one lists itself: CedarLoom's own files are in its cedarloom.json, as those of the kinds below are.
  gatePaths: { paths: [], names: [], containers: false },
  // What decides access and the config: rulesets, the settings, CODEOWNERS in every place the hosts read it, cedarloom.json, and .cedarloom, which holds a worker's result file.
  trustPaths: { paths: ['.github/rulesets', '.github/settings.yml', '.github/CODEOWNERS', '.gitlab/CODEOWNERS', '.gitea/CODEOWNERS', '.forgejo/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS', 'cedarloom.json'], names: ['.cedarloom'], containers: false },
  // The providers that decide trust: which code reads a merge's checks and reviews, runs the merge or routes API keys. A repository lists its own.
  providerPaths: { paths: [], names: [], containers: false },
  // What changes what is installed or merged without a person: update and merge bots, and release-please's manifest (which every release pull request changes).
  supplyChainPaths: { paths: ['.github/renovate.json', '.github/renovate.json5', '.github/renovate.jsonc', '.github/mergify.yml', '.github/mergify.yaml', '.github/.kodiak.toml', 'renovate.json', 'renovate.jsonc', 'renovate.json5', '.renovaterc', '.renovaterc.json', '.renovaterc.jsonc', '.renovaterc.json5', '.mergify.yml', '.mergify.yaml', '.mergify', '.kodiak.toml', '.release-please-manifest.json'], names: [], containers: false },
};

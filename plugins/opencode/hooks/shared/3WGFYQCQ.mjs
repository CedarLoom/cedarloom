// node_modules/@cedarloom/contracts/src/owner-paths.mjs
var OWNER_KIND_NAMES = ["ciPaths", "hookPaths", "gatePaths", "trustPaths", "providerPaths", "supplyChainPaths"];
var OWNER_KINDS = {
  // What runs in CI with its secrets: the workflows and actions of every host, Copilot's custom agents (whose MCP servers run there) and the pipeline files.
  ciPaths: { paths: [".github/workflows", ".github/actions", ".github/agents", ".gitlab-ci.yml", ".gitlab", ".gitea/workflows", ".gitea/actions", ".forgejo/workflows", ".forgejo/actions", "azure-pipelines.yml", "azure-pipelines.yaml", ".azuredevops"], names: [], containers: false },
  // What runs commands on the host or steers a session: orca.yaml, agent settings, skills and subagents (hooks and shell lines in their front matter), OpenCode's plugins and config, Copilot CLI's hooks, settings, MCP and language servers, extensions and skills, Gemini CLI's settings, Antigravity's hooks, MCP servers, editor tasks, git hooks, dev containers and container files, at any depth.
  hookPaths: { paths: ["orca.yaml", ".github/hooks", ".github/copilot", ".github/mcp.json", ".github/lsp.json", ".github/extensions", ".github/skills"], names: [".claude", ".copilot", ".opencode", "opencode.json", "opencode.jsonc", ".gemini", ".agents", ".mcp.json", ".codex", ".cursor", ".vscode", ".husky", ".githooks", ".pre-commit-config.yaml", ".devcontainer", ".devcontainer.json"], containers: true },
  // The code of a merge gate and a guard, which a repository that holds one lists itself: CedarLoom's own files are in its cedarloom.json, as those of the kinds below are.
  gatePaths: { paths: [], names: [], containers: false },
  // What decides access and the config: rulesets, the settings, CODEOWNERS in every place the hosts read it, cedarloom.json, and .cedarloom, which holds a worker's result file.
  trustPaths: { paths: [".github/rulesets", ".github/settings.yml", ".github/CODEOWNERS", ".gitlab/CODEOWNERS", ".gitea/CODEOWNERS", ".forgejo/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS", "cedarloom.json"], names: [".cedarloom"], containers: false },
  // The providers that decide trust: which code reads a merge's checks and reviews, runs the merge or routes API keys. A repository lists its own.
  providerPaths: { paths: [], names: [], containers: false },
  // What changes what is installed or merged without a person: update and merge bots, and release-please's manifest (which every release pull request changes).
  supplyChainPaths: { paths: [".github/renovate.json", ".github/renovate.json5", ".github/renovate.jsonc", ".github/mergify.yml", ".github/mergify.yaml", ".github/.kodiak.toml", "renovate.json", "renovate.jsonc", "renovate.json5", ".renovaterc", ".renovaterc.json", ".renovaterc.jsonc", ".renovaterc.json5", ".mergify.yml", ".mergify.yaml", ".mergify", ".kodiak.toml", ".release-please-manifest.json"], names: [], containers: false }
};

export {
  OWNER_KIND_NAMES,
  OWNER_KINDS
};

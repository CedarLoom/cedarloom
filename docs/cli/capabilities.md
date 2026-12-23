# cedarloom capabilities

## `cedarloom capabilities --json`

Verifies the installed CedarLoom plugin in the plugin agent (`pluginAgent`) and prints its resolved capabilities for the current folder as JSON, with zero network or model calls.

- Prints `{"active": true, "version", "features", "providers", "skills", "githubHost", "contract"}`: `version` is the installed plugin version, `contract` the version of the [JSON contract](../../cli/README.md#json-contract), `features` holds each resolved feature switch, `providers` holds the resolved `repository` and `issues` providers, `skills` lists the plugin's active skills (`away` stays out while `features.away` is off), and `githubHost` is the GitHub host CedarLoom's GitHub links lead to: the `GH_HOST` of the environment the command runs in, in lower case and with a subdomain of `github.com` as `github.com`, else `github.com`.
- Exits 0 when a matching plugin is installed and readable and the config resolves; exits non-zero otherwise.

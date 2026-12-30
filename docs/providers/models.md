# Model providers

A model provider is one serving route of the open-weight models: a hosted API or an endpoint of your own ([decision 0009](../decisions/0009-providers-by-capability.md)). OpenCode runs the open models, as it already runs any `provider/model`. The grade table lists them on OpenCode beside the Claude, Codex and Gemini rows ([Model map](../plugins/index.md#model-map)). A listed model costs nothing until you configure one of its routes. Your own endpoint, `openai-compatible`, is supported: a [weekly run](../development.md#live-providers) drives a real OpenCode worker through it, against a server with fixed answers. Every other model provider is experimental: its contract is kept against the vendor's documentation, never against a live account. The OpenCode worker is experimental on each of them ([Session providers](session.md)).

## Open-weight models

The grade table names each model by its Hugging Face repo id. A grade's list goes first one first: a pick takes the first model that has a route now, and never a model only a lower grade lists. Qwen3.8 27B goes first in `fast`: its card reports 73.0 on Terminal-Bench 2.1 and 61.7 on SWE-bench Pro, run by its vendor.

| Grade | Model | Parameters, total / active | Licence | Routes and their model ids |
|---|---|---|---|---|
| `frontier` | [`moonshotai/Kimi-K3.1-Pro`](https://huggingface.co/moonshotai/Kimi-K3.1-Pro) | 2.8T / 104B | Kimi K3.1 Pro License | `openrouter` `moonshotai/kimi-k3.1-pro`, `moonshotai` `kimi-k3.1-pro` |
| `frontier` | [`deepseek-ai/DeepSeek-V4-Pro-0813`](https://huggingface.co/deepseek-ai/DeepSeek-V4-Pro-0813) | 1.6T / 49B ([V4 Pro card](https://huggingface.co/deepseek-ai/DeepSeek-V4-Pro)) | MIT | `openrouter` `deepseek/deepseek-v4-pro-0813`, `deepseek` `deepseek-v4-pro` |
| `frontier` | [`zai-org/GLM-5.3`](https://huggingface.co/zai-org/GLM-5.3) | 753B / not stated (8 of 256 experts per token) | `glm-5.3` | `openrouter` `z-ai/glm-5.3`, `zai` `glm-5.3` |
| `frontier` | [`Qwen/Qwen3.8-2.4T-A95B`](https://huggingface.co/Qwen/Qwen3.8-2.4T-A95B) | 2.4T / 95B | `qwen3.8-max` | `openrouter` `qwen/qwen3.8-2.4t-a95b` |
| `frontier` | [`mistralai/Mistral-Large-4-1T-A52B`](https://huggingface.co/mistralai/Mistral-Large-4-1T-A52B) | 1T / 52B | Mistral Ecosystem Open-Weight License | `openrouter` `mistralai/mistral-large-4-0`, `mistral` `mistral-large-4` |
| `standard` | [`deepseek-ai/DeepSeek-V4.1-Flash-1214`](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214) | 552B backbone / 16B in decoding ([V4.1 Flash card](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash)) | MIT | `openrouter` `deepseek/deepseek-v4.1-flash-1214`, `deepseek` `deepseek-flash` |
| `standard` | [`zai-org/GLM-5.3-Flash`](https://huggingface.co/zai-org/GLM-5.3-Flash) | 320B / 18B | MIT | `openrouter` `z-ai/glm-5.3-flash`, `zai` `glm-5.3-flash` |
| `standard` | [`MiniMaxAI/MiniMax-M3.1-Flash`](https://huggingface.co/MiniMaxAI/MiniMax-M3.1-Flash) | 428B / 23B | `minimax-community` | `openrouter` `minimax/minimax-m3.1-flash`, `minimax` `MiniMax-M3.1-Flash` |
| `standard` | [`Qwen/Qwen3-Coder-480B-A35B-Instruct`](https://huggingface.co/Qwen/Qwen3-Coder-480B-A35B-Instruct) | 480B / 35B | Apache 2.0 | `openrouter` `qwen/qwen3-coder` |
| `fast` | [`Qwen/Qwen3.8-27B`](https://huggingface.co/Qwen/Qwen3.8-27B) | 27B, dense | Apache 2.0 | `openrouter` `qwen/qwen3.8-27b` |
| `fast` | [`openai/gpt-oss-120b`](https://huggingface.co/openai/gpt-oss-120b) | 117B / 5.1B | Apache 2.0 | `openrouter` `openai/gpt-oss-120b` |
| `fast` | [`Qwen/Qwen3-Coder-Next`](https://huggingface.co/Qwen/Qwen3-Coder-Next) | 80B / 3B | Apache 2.0 | `openrouter` `qwen/qwen3-coder-next` |
| `fast` | [`Qwen/Qwen4-35B-A3B`](https://huggingface.co/Qwen/Qwen4-35B-A3B) | 35B / 3B | Apache 2.0 | `openrouter` `qwen/qwen4-35b-a3b`, `alibaba` `qwen4-35b-a3b` |
| `fast` | [`openai/gpt-oss-20b`](https://huggingface.co/openai/gpt-oss-20b) | 21B / 3.6B | Apache 2.0 | `openrouter` `openai/gpt-oss-20b` |
| `fast` | [`mistralai/Devstral-Small-2-24B-Instruct-2512`](https://huggingface.co/mistralai/Devstral-Small-2-24B-Instruct-2512) | 24B | Apache 2.0 | your own endpoint only |

Every model also runs on `openai-compatible`, your own endpoint, under its Hugging Face repo id. The user config's `grades.opencode.<grade>` replaces a grade's list, each entry `{ "model": "<Hugging Face repo id>" }`.

## Routes

A pick tries the routes in this order and takes the first that is configured, takes the key and lists the model now. It asks each configured route once, all in parallel, within 5 seconds: `GET <base URL>/models` with the key, and on OpenRouter, whose model list answers without a key, `GET <base URL>/key` too. A route is taken for a model only where that list holds the route's id of it, so a model its host retired falls to the next route or the grade's next model. A route with a key requires an `https://` base URL outside loopback (`localhost`, `127.0.0.1`, `[::1]`). An answer other than 2xx, such as a refused key, a rate limit or an outage, or none leaves the route out. [`cedarloom doctor`](../cli/doctor.md) names each configured route that is missing its key or a model.

| Provider | OpenCode provider id | Enable it with | Base URL |
|---|---|---|---|
| OpenRouter, the default route | `openrouter` | `OPENROUTER_API_KEY` | `https://openrouter.ai/api/v1` |
| DeepSeek | `deepseek` | `DEEPSEEK_API_KEY` | `https://api.deepseek.com` |
| Moonshot AI (Kimi) | `moonshotai` | `MOONSHOT_API_KEY` | `https://api.moonshot.ai/v1` |
| Z.ai (GLM) | `zai` | `ZHIPU_API_KEY` | `https://api.z.ai/api/paas/v4` |
| MiniMax | `minimax` | `MINIMAX_API_KEY` | `https://api.minimax.io/v1` |
| Alibaba Cloud Model Studio (Qwen) | `alibaba` | `DASHSCOPE_API_KEY` | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` |
| Mistral | `mistral` | `MISTRAL_API_KEY` | `https://api.mistral.ai/v1` |
| Your own endpoint: vLLM, SGLang or llama.cpp on this machine or another | `openai-compatible` | `OPENAI_COMPATIBLE_BASE_URL`, and `OPENAI_COMPATIBLE_API_KEY` where the server takes a key | the one you set |

## Enable a provider

1. For your own OpenCode sessions, set the provider's key variable in the environment OpenCode starts in, such as `export OPENROUTER_API_KEY=...` in your shell profile. OpenCode reads the same variable for its own catalog provider of that id.
2. For the watcher, whose service gets no variable of your shell, name the key in `workers.models.<provider id>` of the user config ([The watcher's model keys](#the-watchers-model-keys)).
3. For your own endpoint, serve each model under its Hugging Face repo id, which vLLM does by default. Add the provider to `~/.config/opencode/opencode.json`, listing every grade-table model the endpoint serves under `models` ([OpenCode providers](https://opencode.ai/docs/providers)):

```json
{
  "provider": {
    "openai-compatible": {
      "name": "Own endpoint",
      "npm": "@ai-sdk/openai-compatible",
      "options": { "baseURL": "{env:OPENAI_COMPATIBLE_BASE_URL}", "apiKey": "{env:OPENAI_COMPATIBLE_API_KEY}" },
      "models": {
        "openai/gpt-oss-120b": {},
        "openai/gpt-oss-20b": {}
      }
    }
  }
}
```

An OpenCode worker of a graded build runs the grade's first open model a route takes ([Start order](../watcher/start-order.md#candidate-order)). In an OpenCode session `config.mts --roles` searches the routes, and its model roles line names the route's OpenCode model, such as `openrouter/z-ai/glm-5.3`, for each graded role, and the agent's default model where no model of the grade has a route.

### The watcher's model keys

Save the key in a file only you can read, or name a command that prints it, and name that source in the user config. The config never holds the key: the loader refuses one written into it, without printing it.

```sh
cedarloom config set workers.models.openrouter '{"file":"<its absolute path>"}'
cedarloom config set workers.models.openai-compatible '{"baseUrl":"https://llm.example.com/v1","file":"<its absolute path>"}'
```

- `openai-compatible` takes the endpoint's address, `baseUrl`, alone where the server takes no key. With a key the address is `https://` outside this machine. It has no user, query or fragment, as each could hold a secret.
- The watcher reads the keys for its route check and at each start of an OpenCode worker, within 10 seconds together. A route whose key is not read is left out, and a start whose own model runs on that route is refused.
- An OpenCode worker of the `plain` or `terminal` session provider gets every key as the variable above, as its subagents may run on another route. No other agent's worker gets one, and no job file holds one. An extension's session provider gets none.
- A route whose variable the watcher's own environment sets, `OPENAI_COMPATIBLE_BASE_URL` for your own endpoint, keeps that environment's values, and its entry here does not count.
- Your own OpenCode sessions do not read these keys: a session's routes are those of its environment.

## Model servers

A model server serves one open model on a GPU machine while low or medium jobs use it, for an OpenCode provider id whose models a local OpenCode worker runs. An approved extension provides it, the way to add a server CedarLoom starts and stops ([Extension model servers](#extension-model-servers)). A low or medium job runs on one where its level of `models.build` lists its model, `{ "agent": "opencode", "model": "<provider id>/<model>" }`, before the models that take a job while it cannot.

- A job planned for a server takes the first listed server that is free. It starts the server where it is down and waits while it starts, and only where this machine has room for one more worker under its worker cap, memory and disk. It then runs as a local OpenCode worker through your `session` provider, in a worktree on this machine, and commits and pushes as any worker does.
- A start that fails sends those jobs to their level's other models, another free server first, for 30 minutes.
- One job uses a server at a time; another meanwhile takes the level's next model. A server stops on the first poll with no job running on it or waiting for it, and at `cedarloom stop`.
- High and critical work, fixes of a red default branch, retries, judges and continued workers never run on a model server. The loader refuses a server's model in `models.build.high`, in `models.build.critical` and in a `models.build` list without risk classes, which holds for every class.

### Extension model servers

The user config's `modelServers` maps an OpenCode provider id to the model server of an approved extension, `<extension id>/<provider>` ([Extensions](../../site/docs/extensions/where-to-hook-in.mdx#providers)). Only the user config sets it:

```json
{ "modelServers": { "gpu": "gpu-ext/vllm" } }
```

The extension's provider declares the `model` capability and keeps core's schema for it ([`model.schema.json`](../../cli/contract/providers/model.schema.json)), whose answers the watcher checks:

| Subcommand | Gets | Prints |
|---|---|---|
| `up` | `{ "model": "<model>" }`, the candidate's model after its provider id | `{ "started": true }` once the start runs, which goes on detached and serves the model also where the server is up with another one, or `{ "started": false, "reason" }` |
| `status` | nothing | `{ "state": "up", "model" }`, `{ "state": "starting" }` or `{ "state": "down" }` |
| `down` | nothing | `{ "stopped": true }` or `{ "stopped": false, "reason" }`, ending a start still running |

`up` and `status` end within the extension time limit, 30 seconds, and `down` within 90 seconds. The watcher reads `status` on each poll while the server starts: `up` with the model takes the job, `down` or 60 minutes of `starting` fails the start, and a start it did not ask for is waited for the same way. It records each server it asks to start until its `down` answers, so a watcher restart, a server taken out of `modelServers` or pointed elsewhere, and `cedarloom stop` still stop it; after a `down` that fails, the next comes 5 minutes later. Your OpenCode config holds the provider id with the server's endpoint ([Enable a provider](#enable-a-provider)).

## Extension batch providers

An approved extension may provide a batch provider: its manifest declares it with `"capability": "batch"` ([Extensions](../../site/docs/extensions/where-to-hook-in.mdx#providers)), and a judge candidate names it as `{ "agent": "opencode", "model": "<extension id>/<provider>/<Hugging Face repo id>" }`. A four-part model counts as one only where an installed extension's manifest declares that batch provider, so a hosted OpenCode model of four parts stays no batch judge. The judge then sends all of a pass's prompts to its `run` subcommand at once ([Monitor](../monitor.md#rubric-scores)). Core checks what `run` takes and prints against its schema, `packages/providers/src/batch/extension.schema.json`, published as `cli/contract/providers/batch.schema.json`:

| Subcommand | Argument | Prints |
|---|---|---|
| `run` | the path of a file (mode `600`, removed after the run) holding `{"model", "prompts"}`: the Hugging Face repo id and the prompts | `{"answers"}`: one per prompt, in their order, each `{"text", "tokens"}` (`tokens` as `{"input", "output", "cacheWrite"}`, or `null` where unread) or `{"error"}` |

Core refuses answers whose count is not the prompts'. A run stops after 3 hours and may print up to 64 MiB; an interrupt stops the run, and its input file, which holds the judge's transcripts, goes with it. The judge's transcripts reach the extension's code, in the `ext run` environment. The providers layer reaches it only as a child process: `packages/providers/src/batch/extension.mts` runs `packages/extensions/src/batch.mts`, with the prompts on its stdin, which verifies the extension's approval and folder first.

## Sources

Parameters and licences come from each model card linked above. The API ids come from [OpenRouter's catalog as models.dev lists it](https://models.dev/api.json), [DeepSeek's models](https://api-docs.deepseek.com/quick_start/pricing), [Kimi K3.1 Pro's card](https://huggingface.co/moonshotai/Kimi-K3.1-Pro), [Z.ai GLM-5.3](https://docs.z.ai/guides/llm/glm-5.3) and [GLM-5.3-Flash](https://docs.z.ai/guides/llm/glm-5.3-flash), [MiniMax's models](https://platform.minimax.io/docs/guides/models-intro), [Alibaba Cloud Model Studio](https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope) and [Mistral's models](https://docs.mistral.ai/getting-started/models/models_overview/).

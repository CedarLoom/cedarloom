# Model providers

A model provider is one serving route of the open-weight models: a hosted API or an endpoint of your own ([decision 0009](../decisions/0009-providers-by-capability.md)). OpenCode runs the open models, as it already runs any `provider/model`. The grade table lists them on OpenCode beside the Claude, Codex and Gemini rows ([Model map](../plugins/index.md#model-map)). A listed model costs nothing until you configure one of its routes. Every model provider is experimental: its contract is kept against the vendors' documentation, never against a live account.

## Open-weight models

The grade table names each model by its Hugging Face repo id. A grade's list goes first one first: a pick takes the first model that has a route now, and never a model only a lower grade lists. Qwen3.8 27B goes first in `fast`: its card reports 73.0 on Terminal-Bench 2.1 and 61.7 on SWE-bench Pro, run by its vendor, and at FP8 it fits one Colab GPU, where the judge runs it as a `colab/` candidate ([Colab](colab.md)).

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

A pick tries the routes in this order and takes the first that is configured, serves the model and takes the key now. It asks each configured route once, all in parallel, within 5 seconds: `GET <base URL>/models` with the key, and on OpenRouter, whose model list answers without a key, `GET <base URL>/key`. A route with a key requires an `https://` base URL outside loopback (`localhost`, `127.0.0.1`, `[::1]`). An answer other than 2xx, such as a refused key, a rate limit or an outage, or none leaves the route out, and `openai-compatible` must also list the model.

| Provider | OpenCode provider id | Enable it with | Base URL |
|---|---|---|---|
| OpenRouter, the default route | `openrouter` | `OPENROUTER_API_KEY` | `https://openrouter.ai/api/v1` |
| DeepSeek | `deepseek` | `DEEPSEEK_API_KEY` | `https://api.deepseek.com` |
| Moonshot AI (Kimi) | `moonshotai` | `MOONSHOT_API_KEY` | `https://api.moonshot.ai/v1` |
| Z.ai (GLM) | `zai` | `ZHIPU_API_KEY` | `https://api.z.ai/api/paas/v4` |
| MiniMax | `minimax` | `MINIMAX_API_KEY` | `https://api.minimax.io/v1` |
| Alibaba Cloud Model Studio (Qwen) | `alibaba` | `DASHSCOPE_API_KEY` | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` |
| Mistral | `mistral` | `MISTRAL_API_KEY` | `https://api.mistral.ai/v1` |
| Your own endpoint: vLLM, SGLang or llama.cpp on this machine or a Colab VM | `openai-compatible` | `OPENAI_COMPATIBLE_BASE_URL`, and `OPENAI_COMPATIBLE_API_KEY` where the server takes a key | the one you set |

## Enable a provider

1. Set the provider's key variable in the environment OpenCode starts in, such as `export OPENROUTER_API_KEY=...` in your shell profile. OpenCode reads the same variable for its own catalog provider of that id.
2. For your own endpoint, serve each model under its Hugging Face repo id, which vLLM does by default. Add the provider to `~/.config/opencode/opencode.json`, listing every grade-table model the endpoint serves under `models` ([OpenCode providers](https://opencode.ai/docs/providers)):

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

An OpenCode worker of a graded build runs the grade's first open model a route takes ([Start order](../watcher/start-order.md#candidate-order)). Each OpenCode session searches the routes once when it starts, and its model line names the route's OpenCode model, such as `openrouter/z-ai/glm-5.3`, for each graded role, and the agent's default model where no model of the grade has a route.

## Extension batch providers

An approved extension may provide a batch provider: its manifest declares it with `"capability": "batch"` ([Extensions](../../site/docs/extensions.mdx)), and a judge candidate names it as `{ "agent": "opencode", "model": "<extension id>/<provider>/<Hugging Face repo id>" }`, four parts where a built-in batch provider's model has three. A four-part model counts as one only where an installed extension's manifest declares that batch provider, so a hosted OpenCode model of four parts stays no batch judge. The judge then sends all of a pass's prompts to its `run` subcommand at once, as it does to the `colab` batch provider ([Monitor](../monitor.md#rubric-scores)). Core checks what `run` takes and prints against its schema, `providers/batch/extension.schema.json`, published as `cli/contract/providers/batch.schema.json`:

| Subcommand | Argument | Prints |
|---|---|---|
| `run` | the path of a file (mode `600`, removed after the run) holding `{"model", "prompts"}`: the Hugging Face repo id and the prompts | `{"answers"}`: one per prompt, in their order, each `{"text", "tokens"}` (`tokens` as `{"input", "output", "cacheWrite"}`, or `null` where unread) or `{"error"}` |

Core refuses answers whose count is not the prompts'. A run stops after 3 hours and may print up to 64 MiB; an interrupt waits for the run to end, so its input file, which holds the judge's transcripts, goes with it. The judge's transcripts reach the extension's code, in the `ext run` environment. The providers layer reaches it only as a child process: `providers/batch/extension.mts` runs `extensions/batch.mts`, with the prompts on its stdin, which verifies the extension's approval and folder first.

## Sources

Parameters and licences come from each model card linked above. The API ids come from [OpenRouter's catalog as models.dev lists it](https://models.dev/api.json), [DeepSeek's models](https://api-docs.deepseek.com/quick_start/pricing), [Kimi K3.1 Pro's card](https://huggingface.co/moonshotai/Kimi-K3.1-Pro), [Z.ai GLM-5.3](https://docs.z.ai/guides/llm/glm-5.3) and [GLM-5.3-Flash](https://docs.z.ai/guides/llm/glm-5.3-flash), [MiniMax's models](https://platform.minimax.io/docs/guides/models-intro), [Alibaba Cloud Model Studio](https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope) and [Mistral's models](https://docs.mistral.ai/getting-started/models/models_overview/).

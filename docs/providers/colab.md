# Colab

The `colab` batch provider (experimental) runs a list of prompts as one vLLM batch on a Google Colab GPU session and brings back only the answers file ([decision 0009](../decisions/0009-providers-by-capability.md)). The rubric judge ([Rubric scores](../monitor.md#rubric-scores)) uses it to grade a whole scoring pass in one session instead of one hosted model call per prompt. Its contract is `plugins/cedarloom/providers/batch/contract.mts`.

## What a batch does

1. `colab new --gpu H100`, else `colab new --gpu A100`, under a session name of its own (`cedarloom-batch-<random>`).
2. `colab install 'vllm>=0.19.0'`.
3. `colab upload` of the prompts, as an [OpenAI batch file](https://docs.vllm.ai/en/latest/cli/run-batch/).
4. `colab exec` of `vllm run-batch` on the model, which reads the prompts file and writes an answers file on the VM. vLLM listens on no port.
5. `colab download` of the answers file.
6. `colab stop`, also when a step before it fails.

A batch fails after 30 minutes without output and after 3 hours in all, and the session stops either way. When `colab stop` fails, the run logs the session's name: stop it with `colab stop -s <name>`, as it spends units until it stops.

The transcripts the judge grades go to the Colab VM, which runs under Google's terms, and nowhere else.

## Turn it on

1. Install the [Colab CLI](https://github.com/googlecolab/google-colab-cli) on Linux or macOS (`uv tool install google-colab-cli`) and put `colab` on the `PATH` that runs `cedarloom score`.
2. Sign in once with any `colab` command, such as `colab sessions`, and keep a paid compute-unit balance above zero.
3. In the user config, turn the judge on and name the Colab model as its candidate:

```json
{
  "features": { "judge": true },
  "models": { "judge": [{ "agent": "opencode", "model": "colab/Qwen/Qwen3.6-27B-FP8" }] }
}
```

4. Run `cedarloom score`, or `node <plugin folder>/monitor/score.mts --agent opencode`. The watcher's [leftover runs](../watcher/scheduled.md#leftover-runs) spend a hosted agent's usage room, so they skip a Colab judge.

The candidate's model is `colab/` and a Hugging Face repo id. The default, [`Qwen/Qwen3.6-27B-FP8`](https://huggingface.co/Qwen/Qwen3.6-27B-FP8), is 30.9 GB of weights and fits one H100. Its card reports 77.2 on SWE-bench Verified and 59.3 on Terminal-Bench 2.0. Where it does not fit or load, [`Qwen/Qwen3.6-35B-A3B-FP8`](https://huggingface.co/Qwen/Qwen3.6-35B-A3B-FP8) reports 73.4 and 51.5 and runs 3B parameters per token. vLLM runs these FP8 checkpoints on an A100 with its weight-only FP8 kernels ([quantization](https://docs.vllm.ai/en/latest/features/quantization/)).

## Units per hour

Google publishes no compute-unit rate per accelerator. `colab usage` prints the balance and the account's current rate (`Usage rate: <units>/hr`) while a session runs, so run it during a batch to read what an H100 or A100 burns. A batch spends units from `colab new` to `colab stop`, the model's download and load included, and nothing between batches.

## Colab's terms

The [Colab FAQ](https://research.google.com/colaboratory/faq.html#disallowed-activities) disallows, on every runtime, web service offerings not related to interactive compute and connecting to remote proxies. A batch runs your own job through the Colab CLI, starts no server that anything outside the VM reaches, uses no proxy, and ends with its session. The FAQ restricts running without a notebook UI only for runtimes without a positive compute-unit balance, so keep one.

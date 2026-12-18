# Colab

CedarLoom ships two experimental Colab providers ([decision 0009](../decisions/0009-providers-by-capability.md)):

- The `colab` **batch** provider (`plugins/cedarloom/providers/batch/contract.mts`) runs a list of prompts as one vLLM batch on a Google Colab GPU session and brings back only the answers file. The rubric judge ([Rubric scores](../monitor.md#rubric-scores)) uses it to grade a whole scoring pass in one session instead of one hosted model call per prompt.
- The `colab` **model server** (`plugins/cedarloom/providers/model/colab.mts`) serves one open model from a Colab GPU session to this machine, and OpenCode runs it here as `colab/<Hugging Face repo id>` ([Model server](#model-server)).

## Model server

The model server runs vLLM alone on one Colab GPU session, `cedarloom-colab-model`, and reaches it through an SSH tunnel. The VM holds no repository, git credential or token. The worker, its worktree, its commits and their signatures stay on this machine.

```sh
node <plugin folder>/providers/model/colab.mts up [--model <Hugging Face repo id>]
node <plugin folder>/providers/model/colab.mts status
node <plugin folder>/providers/model/colab.mts down
```

- `up` starts the session on an A100, else an H100, and installs `vllm>=0.19.0`. It starts `vllm serve` on the VM's `127.0.0.1:8000` with a key made for this session, then opens `ssh -N -L 127.0.0.1:18000:127.0.0.1:8000` through `colab ssh --proxy-mode`, the Colab CLI's own signed-in WebSocket. It prints `{ session, gpu, model, baseUrl, reused }` once vLLM lists the model, and returns at once where the same model already answers. The default model is `Qwen/Qwen3.8-27B-FP8`. The first start downloads its weights; a start that gets no answer within 40 minutes, fails at any step, or gets SIGINT or SIGTERM stops the session once its current step ends.
- The key sits in `~/.local/state/cedarloom/model/colab/key` with mode `600`, replaced atomically by `up` on each session. It reaches the VM on ssh's standard input, and vLLM reads it from there into its environment, so it never goes on a command line, in a log or in the Colab CLI's history. A runtime takes one ssh connection at a time, which the tunnel holds: vLLM starts detached from the notebook kernel through `colab exec`. The tunnel uses an SSH key made for this server alone, in the same folder.
- `down` ends an `up` still starting and waits up to a minute for it to stop its session, then closes the tunnel, stops the session, deletes the SSH key, and empties `key` in place (mode `600`) so OpenCode's `{file:...}` reference stays valid while the server is down. A session spends units until it stops: where `down` cannot stop it, it names the session for `colab stop -s <name>`.

OpenCode reaches the server as its `colab` provider. Run `down` once before the first `up` so the empty `key` file exists, then add it to `~/.config/opencode/opencode.json` ([OpenCode providers](https://opencode.ai/docs/providers)):

```json
{
  "provider": {
    "colab": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Colab",
      "options": { "baseURL": "http://127.0.0.1:18000/v1", "apiKey": "{file:~/.local/state/cedarloom/model/colab/key}" },
      "models": { "Qwen/Qwen3.8-27B-FP8": { "limit": { "context": 131072, "output": 16384 } } }
    }
  }
}
```

`opencode models colab` then lists the model. `opencode run --model colab/Qwen/Qwen3.8-27B-FP8` runs it while the server is up.

### Routine routing in the watcher

To send routine jobs to the model server, list its model first under `models.build.routine`, with the models that take a job while it cannot:

```json
{
  "models": {
    "build": {
      "routine": [
        { "agent": "opencode", "model": "colab/Qwen/Qwen3.8-27B-FP8" },
        { "agent": "claude", "model": "sonnet", "effort": "medium" }
      ]
    }
  }
}
```

The other levels keep their models: a per-level map replaces only the levels it names. Unlisted, Colab takes no job.

- A routine job planned for Colab starts the server where it is down and waits while it starts, and only where this machine has room for one more worker under its worker cap, memory and disk. It then runs as a local OpenCode worker through your `session` provider, in a worktree on this machine, and commits and pushes as any worker does.
- A start that fails, as when Colab has no A100 or H100 free (it answers within minutes), sends routine jobs to the level's next models for 30 minutes.
- One routine job uses the server at a time; another meanwhile takes the level's next model. The server stops on the first poll with no routine job running on it or waiting for it, and at `cedarloom stop`.
- Elevated and critical work, fixes of a red default branch, retries, judges and continued workers never run on Colab.
- The watcher needs `colab`, `ssh` and `ssh-keygen` on its `PATH`, and OpenCode's `colab` provider as above.

## What a batch does

1. `colab new --gpu A100`, else `colab new --gpu H100`, the cheaper GPU first, under a session name of its own (`cedarloom-batch-<random>`).
2. `colab install 'vllm>=0.19.0'`.
3. `colab upload` of the prompts, as an [OpenAI batch file](https://docs.vllm.ai/en/latest/cli/run-batch/).
4. `colab exec` of `vllm run-batch` on the model, which reads the prompts file and writes an answers file on the VM. vLLM listens on no port.
5. `colab download` of the answers file.
6. `colab stop`, also when a step before it fails.

The vLLM run fails after 30 minutes without output and after 3 hours in all; with the start, install and file steps a session lasts at most about 4 hours, and it stops either way. The run logs the session's name when it starts. A session spends units until it stops: where the run logs that `colab stop` failed or that the account's sessions changed, `colab sessions` lists them, and `colab stop -s <name or endpoint>` or `colab stop --all` stops one. A start that fails while the server's sessions change, as after a start that timed out, starts no other GPU.

The transcripts the judge grades go to the Colab VM, which runs under Google's terms, and nowhere else.

## Turn it on

1. Install the [Colab CLI](https://github.com/googlecolab/google-colab-cli) on Linux or macOS (`uv tool install google-colab-cli`) and put `colab` on the `PATH` that runs the scoring.
2. Sign in once with any `colab` command, such as `colab sessions`, and keep a paid compute-unit balance above zero.
3. In the user config, turn the judge on and name the Colab model as its candidate:

```json
{
  "features": { "judge": true },
  "models": { "judge": [{ "agent": "opencode", "model": "colab/Qwen/Qwen3.8-27B-FP8" }] }
}
```

4. Run `node <plugin folder>/monitor/score.mts`: it grades every due job, the Colab judge's as one batch per model. The watcher's [leftover runs](../watcher/scheduled.md#leftover-runs) spend a hosted agent's usage room, so they skip a Colab judge. `cedarloom score <owner/repo#n>` grades one task's jobs and starts a whole session for their few prompts.

The candidate's model is `colab/` and a Hugging Face repo id. The default, [`Qwen/Qwen3.8-27B-FP8`](https://huggingface.co/Qwen/Qwen3.8-27B-FP8), is 30.9 GB of weights and fits one H100. [Its card](https://huggingface.co/Qwen/Qwen3.8-27B) reports 73.0 on Terminal-Bench 2.1 and 61.7 on SWE-bench Pro, against 63.4 and 53.5 for Qwen3.6-27B. It is the first `fast` open model ([Open-weight models](models.md#open-weight-models)); the judge runs it only through this `colab/` candidate. Where it does not fit or load, [`Qwen/Qwen3.6-35B-A3B-FP8`](https://huggingface.co/Qwen/Qwen3.6-35B-A3B-FP8) reports 73.4 on SWE-bench Verified and 51.5 on Terminal-Bench 2.0 and runs 3B parameters per token. vLLM runs these FP8 checkpoints on an A100 with its weight-only FP8 kernels ([quantization](https://docs.vllm.ai/en/latest/features/quantization/)). The batch and the model server ask for a 131,072-token context with an fp8 KV cache: on a Colab A100 (40 GB) the weights take 28.8 GiB and leave 6.3 GiB, where a 16-bit cache of that context needs 8.5 GiB. The default model is a hybrid with one Mamba cache block per running sequence, 175 of them on that A100, so vLLM's default of 256 sequences fails its start: the batch runs at most 128 at once, the model server 16. A model that does not load fails the batch or the start, and stops the session.

## Units per hour

Google publishes no compute-unit rate per accelerator. `colab usage` prints the balance and the account's current rate (`Usage rate: <units>/hr`) while a session runs, so run it during a batch to read what an H100 or A100 burns. A batch spends units from `colab new` to `colab stop`, the model's download and load included, and nothing between batches.

## Colab's terms

The [Colab FAQ](https://research.google.com/colaboratory/faq.html#disallowed-activities) disallows, on every runtime, web service offerings not related to interactive compute and connecting to remote proxies. A batch runs your own job through the Colab CLI, starts no server that anything outside the VM reaches, uses no proxy, and ends with its session. The FAQ restricts running without a notebook UI only for runtimes without a positive compute-unit balance, so keep one. The model server reaches vLLM only through the Colab CLI's own SSH bridge, from this machine, for your own workers; whether an unattended watcher may use it is your call under these terms.

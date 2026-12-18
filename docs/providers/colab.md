# Colab

CedarLoom ships two experimental Colab providers ([decision 0009](../decisions/0009-providers-by-capability.md)):

- The `colab` **batch** provider (`plugins/cedarloom/providers/batch/contract.mts`) runs a list of prompts as one vLLM batch on a Google Colab GPU session and brings back only the answers file. The rubric judge ([Rubric scores](../monitor.md#rubric-scores)) uses it to grade a whole scoring pass in one session instead of one hosted model call per prompt.
- The `colab` **session** provider (`plugins/cedarloom/providers/session/colab.mts`, [Session providers](session.md)) runs a whole routine worker job inside one Colab GPU session (A100, else H100): vLLM serves `Qwen/Qwen3.8-27B-FP8` on `127.0.0.1` inside the VM only, OpenCode runs the brief against that local server with zero GitHub credentials, and the host downloads a git bundle from the VM and pushes the branch and opens or updates the pull request from the host.
- The `colab` **model server** (`plugins/cedarloom/providers/model/colab.mts`) serves one open model from a Colab GPU session to this machine, and OpenCode runs it here as `colab/<Hugging Face repo id>` ([Model server](#model-server)).

## Model server

The model server runs vLLM alone on one Colab GPU session, `cedarloom-colab-model`, and reaches it through an SSH tunnel. The VM holds no repository, git credential or token. The worker, its worktree, its commits and their signatures stay on this machine.

```sh
node <plugin folder>/providers/model/colab.mts up [--model <Hugging Face repo id>]
node <plugin folder>/providers/model/colab.mts status
node <plugin folder>/providers/model/colab.mts down
```

- `up` starts the session on an A100, else an H100, and installs `vllm>=0.19.0`. It starts `vllm serve` on the VM's `127.0.0.1:8000` with a key made for this session, then opens `ssh -N -L 127.0.0.1:18000:127.0.0.1:8000` through `colab ssh --proxy-mode`, the Colab CLI's own signed-in WebSocket. It prints `{ session, gpu, model, baseUrl, reused }` once vLLM lists the model, and returns at once where the same model already answers. The default model is `Qwen/Qwen3.8-27B-FP8`. The first start downloads its weights; a start that gets no answer within 40 minutes, or fails at any step, stops the session.
- The key sits in `~/.local/state/cedarloom/model/colab/key` with mode `600`. It reaches the VM on ssh's standard input and vLLM through its environment, never on a command line, in a log or in the Colab CLI's history. The tunnel uses an SSH key made for this server alone, in the same folder.
- `down` closes the tunnel, stops the session, and deletes both keys. A session spends units until it stops: where `down` cannot stop it, it names the session for `colab stop -s <name>`.

OpenCode reaches the server as its `colab` provider. Add it to `~/.config/opencode/opencode.json` ([OpenCode providers](https://opencode.ai/docs/providers)):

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

## Session provider (`session: "colab"`)

Set `session: "colab"` (in JSON: `"session": "colab"`) in your user config, with a GitHub App credential under `workers.tokens.github`:

```json
{
  "session": "colab",
  "workers": {
    "tokens": {
      "github": {
        "app": {
          "client": "Iv1.0123456789abcdef",
          "key": { "file": "/path/to/github-app.pem" }
        }
      }
    }
  }
}
```

Keep the key outside `~/.config/cedarloom`, the state folder and the watched clones, as in `~/.local/share/cedarloom-secrets`. The watcher reads it there to learn the App's bot login, and refuses a key in a folder a worker could write ([A GitHub App](sandbox.md#a-github-app)).

### What a Colab session job does

1. `start` validates the brief, target GitHub repository, `colab` CLI, and GitHub App config, then starts a detached runner and returns immediately.
2. The runner starts one session (`colab new --gpu A100`, else `H100`) under a unique name (`cedarloom-job-<random>`).
3. **Clone step (host-side read-only token, zero tokens on the VM):** mints a fresh single-repository GitHub App installation token (`contents: read`, expires within an hour) on the host, clones and checks out the branch (and `--merge` if given) into a temporary host repository using `GIT_CONFIG_COUNT` (never on `argv`), uploads a git bundle to `/content/cedarloom-in.bundle`, and unpacks `/content/repo` on the VM with zero GitHub credentials. Neither read nor write tokens ever enter the Colab VM or local `colab-cli` history.
4. **Agent step (no GitHub token):** refuses repositories or VM paths containing `.opencode`, `opencode.json` or `opencode.jsonc`, installs `vllm>=0.19.0`, enforces the pinned `opencode-ai` version (installing it into an isolated prefix if absent or mismatched), starts `vllm serve` bound strictly to `127.0.0.1:8000` with a random per-session API key and `--tool-call-parser qwen3_coder --reasoning-parser qwen3`, and runs OpenCode with isolated `OPENCODE_CONFIG_DIR` and `XDG_CONFIG_HOME` pointing only at `http://127.0.0.1:8000/v1`. Once the agent step starts, `run.log`, `vllm.log` and `.cedarloom/result.json` are downloaded on a best-effort basis in `finally` (an install failure before the agent step starts or a download failure may leave no local artifact).
5. **Bundle and host push step (write token never enters the VM):** after OpenCode exits, a zero-token VM step validates `.cedarloom/result.json` and writes a `git bundle` when commits exist ahead of base with no `question`, `reason` or `done`. The host validates the downloaded `.cedarloom/result.json`, downloads the bundle, mints a fresh single-repository write token (`contents: write`, `pull_requests: write`), pushes `refs/heads/<branch>` from a temporary host bare repository, opens or reuses the pull request via the GitHub REST API, and records `pr` in `.cedarloom/result.json`.
6. By default, `stop` and every end of a job, failed or not, run `colab stop -s <session>` so units stop burning immediately. A successful job started with `--keep-session` leaves its named session running for reuse until stopped; if `colab stop` fails, `status`, `stop` and `cleanup` report the failure so you can stop the session by hand with `colab sessions` and `colab stop -s <name or endpoint>` (see [What a batch does](#what-a-batch-does)).

### Routine routing in the watcher

To send routine jobs to Colab first while falling back to your other routine models whenever `colab new` fails, no GPU is free, or the one Colab session is already busy, list the Colab model first under `models.build.routine`:

```json
{
  "models": {
    "build": {
      "routine": [
        { "agent": "opencode", "model": "colab/Qwen/Qwen3.8-27B-FP8" },
        { "agent": "claude", "model": "sonnet", "effort": "medium" }
      ],
      "elevated": [{ "agent": "claude", "model": "opus", "effort": "high" }],
      "critical": [{ "agent": "claude", "model": "opus", "effort": "high" }]
    }
  }
}
```

- One Colab session (`cedarloom-colab-routine`) serves routine jobs in turn and stays warm while another routine job runs or waits; it stops on the first poll with no routine job running or waiting.
- Elevated and critical jobs never start on Colab, even if `session: "colab"` is set.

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

The candidate's model is `colab/` and a Hugging Face repo id. The default, [`Qwen/Qwen3.8-27B-FP8`](https://huggingface.co/Qwen/Qwen3.8-27B-FP8), is 30.9 GB of weights and fits one H100. [Its card](https://huggingface.co/Qwen/Qwen3.8-27B) reports 73.0 on Terminal-Bench 2.1 and 61.7 on SWE-bench Pro, against 63.4 and 53.5 for Qwen3.6-27B. It is the first `fast` open model ([Open-weight models](models.md#open-weight-models)); the judge runs it only through this `colab/` candidate. Where it does not fit or load, [`Qwen/Qwen3.6-35B-A3B-FP8`](https://huggingface.co/Qwen/Qwen3.6-35B-A3B-FP8) reports 73.4 on SWE-bench Verified and 51.5 on Terminal-Bench 2.0 and runs 3B parameters per token. vLLM runs these FP8 checkpoints on an A100 with its weight-only FP8 kernels ([quantization](https://docs.vllm.ai/en/latest/features/quantization/)). The batch asks for a 131,072-token context; whether that fits beside the weights on a 40 GB A100 is untested, and a model that does not load fails the batch and stops the session.

## Units per hour

Google publishes no compute-unit rate per accelerator. `colab usage` prints the balance and the account's current rate (`Usage rate: <units>/hr`) while a session runs, so run it during a batch to read what an H100 or A100 burns. A batch spends units from `colab new` to `colab stop`, the model's download and load included, and nothing between batches.

## Colab's terms

The [Colab FAQ](https://research.google.com/colaboratory/faq.html#disallowed-activities) disallows, on every runtime, web service offerings not related to interactive compute and connecting to remote proxies. A batch runs your own job through the Colab CLI, starts no server that anything outside the VM reaches, uses no proxy, and ends with its session. The FAQ restricts running without a notebook UI only for runtimes without a positive compute-unit balance, so keep one.

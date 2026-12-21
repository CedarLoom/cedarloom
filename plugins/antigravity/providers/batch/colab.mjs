import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { program } from "../../core/git.mjs";
const GPUS = ["A100", "H100"];
const REPO_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const PROMPTS = "/content/cedarloom-prompts.jsonl", ANSWERS = "/content/cedarloom-answers.jsonl";
const MINUTE = 6e4;
const QUIET_SECONDS = 1800, BATCH_MS = 180 * MINUTE;
const MAX_TOKENS = 16384, CONTEXT = 131072;
const code = (model) => [
  "import subprocess",
  `p = subprocess.Popen(['vllm', 'run-batch', '-i', '${PROMPTS}', '-o', '${ANSWERS}', '--model', '${model}', '--max-model-len', '${CONTEXT}', '--kv-cache-dtype', 'fp8', '--max-num-seqs', '128'], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)`,
  'for line in p.stdout: print(line, end="", flush=True)',
  'if p.wait(): raise RuntimeError(f"vllm run-batch ended with {p.returncode}")',
  ""
].join("\n");
const answerText = (content) => content.replace(/^[\s\S]*<\/think>\s*/, "");
function answersOf(text, count) {
  const found = Array.from({ length: count }, () => ({ error: "the batch gave no answer" }));
  for (const line of text.split("\n")) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const i = Number(row?.custom_id);
    if (!Number.isInteger(i) || i < 0 || i >= count) continue;
    const body = row.response?.body;
    const choice = body?.choices?.[0];
    const content = choice?.message?.content;
    if (row.response?.status_code !== 200 || typeof content !== "string") {
      found[i] = { error: `the batch answered ${row.error ? JSON.stringify(row.error).slice(0, 200) : `status ${String(row.response?.status_code)}`}` };
      continue;
    }
    if (choice?.finish_reason === "length") {
      found[i] = { error: `the answer ran past ${MAX_TOKENS} tokens` };
      continue;
    }
    const { prompt_tokens: input, completion_tokens: output } = body?.usage ?? {};
    found[i] = { text: answerText(content), tokens: typeof input === "number" && typeof output === "number" ? { input, output, cacheWrite: 0 } : null };
  }
  return found;
}
const LEFT = "the account's Colab sessions changed; colab sessions lists them, and colab stop -s <name or endpoint> or colab stop --all stops one this run left";
function run(model, prompts, env = process.env) {
  if (!REPO_ID.test(model)) throw new Error(`colab: ${model} is no Hugging Face repo id`);
  if (!prompts.length) return [];
  const file = program("colab", env["PATH"]);
  if (!file) throw new Error("colab: the Colab CLI is not on PATH; install google-colab-cli");
  const session = `cedarloom-batch-${randomBytes(4).toString("hex")}`;
  const call = (args, ms, input = "") => execFileSync(file, args, { env, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: ms, killSignal: "SIGKILL", maxBuffer: 1 << 24, windowsHide: true });
  const colab2 = (args, ms, input = "") => {
    try {
      call([args[0], "-s", session, ...args.slice(1)], ms, input);
    } catch (e) {
      throw new Error(`colab ${args[0]}: ${failure(e)}`);
    }
  };
  const listing = () => {
    try {
      return call(["sessions"], 2 * MINUTE).trim();
    } catch {
      return null;
    }
  };
  const before = listing();
  const dir = mkdtempSync(join(tmpdir(), "cedarloom-batch-"));
  let started = false;
  const hold = () => {
  };
  process.on("SIGINT", hold).on("SIGTERM", hold);
  try {
    writeFileSync(join(dir, "prompts.jsonl"), prompts.map((content, i) => JSON.stringify({ custom_id: String(i), method: "POST", url: "/v1/chat/completions", body: { model, messages: [{ role: "user", content }], max_tokens: MAX_TOKENS } })).join("\n"), { mode: 384 });
    const errors = [];
    for (const gpu of GPUS) {
      try {
        colab2(["new", "--gpu", gpu], 10 * MINUTE);
      } catch (e) {
        errors.push(`${gpu}: ${e.message}`);
        if (before === null || listing() !== before) throw new Error(`colab: no session started (${errors.join("; ")}), and ${before === null ? "colab sessions was unreadable before it" : LEFT}`);
        continue;
      }
      started = true;
      console.error(`colab: session ${session} started on ${gpu}`);
      break;
    }
    if (!started) throw new Error(`colab: no session started (${errors.join("; ")})`);
    colab2(["install", `vllm>=0.19.0`], 30 * MINUTE);
    colab2(["upload", join(dir, "prompts.jsonl"), PROMPTS], 10 * MINUTE);
    colab2(["exec", "--timeout", String(QUIET_SECONDS)], BATCH_MS, code(model));
    colab2(["download", ANSWERS, join(dir, "answers.jsonl")], 10 * MINUTE);
    return answersOf(readFileSync(join(dir, "answers.jsonl"), "utf8"), prompts.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    if (started) try {
      colab2(["stop"], 2 * MINUTE);
    } catch (e) {
      console.error(`colab: could not stop session ${session} (${e.message})`);
    }
    if (started && before !== null && listing() !== before) console.error(`colab: after session ${session}, ${LEFT}`);
    process.off("SIGINT", hold).off("SIGTERM", hold);
  }
}
const failure = (e) => e.code === "ETIMEDOUT" ? "ran past its time limit" : String(e.stderr || e.message).trim().split("\n").at(-1) ?? "";
const colab = { name: "colab", run };
export {
  GPUS,
  colab
};

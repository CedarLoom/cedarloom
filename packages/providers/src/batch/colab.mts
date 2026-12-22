// The colab batch provider (experimental, docs/providers/colab.md): runs a list of prompts as one `vllm run-batch` job on a Colab GPU
// session through the Colab CLI (`colab`), and brings back only the answers file. The session takes an A100, else an H100, and stops
// when the batch ends, failed or not, so it spends compute units only while the batch runs. vLLM reads the prompts from a file and
// writes the answers to one, on the VM alone: it serves no port.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { program } from '@cedarloom/shared/git';
import type { Answer, BatchProvider } from '@cedarloom/contracts/batch';

// Cheapest first: Colab bills an A100 fewer units per hour than an H100, and both hold the default FP8 model.
export const GPUS = ['A100', 'H100'];
// A Hugging Face repo id, as it goes into the code the session runs.
const REPO_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const PROMPTS = '/content/cedarloom-prompts.jsonl', ANSWERS = '/content/cedarloom-answers.jsonl';
const MINUTE = 60_000;
// The batch fails after 30 minutes without output, and after 3 hours in all, so a hung session stops burning units.
const QUIET_SECONDS = 1800, BATCH_MS = 180 * MINUTE;
// The most tokens of one answer, thinking included, and of the context: a judge prompt holds up to 200,000 characters of transcript.
const MAX_TOKENS = 16_384, CONTEXT = 131_072;

// The code the session runs: vLLM's OpenAI batch runner, its output streamed to the cell so the quiet timeout sees progress.
const code = (model: string) => [
  'import subprocess',
  `p = subprocess.Popen(['vllm', 'run-batch', '-i', '${PROMPTS}', '-o', '${ANSWERS}', '--model', '${model}', '--max-model-len', '${CONTEXT}', '--kv-cache-dtype', 'fp8', '--max-num-seqs', '128'], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)`,
  'for line in p.stdout: print(line, end="", flush=True)',
  'if p.wait(): raise RuntimeError(f"vllm run-batch ended with {p.returncode}")',
  '',
].join('\n');

// The answer text without the thinking before it: the model thinks unless told not to, and vLLM's batch runner splits nothing off.
const answerText = (content: string) => content.replace(/^[\s\S]*<\/think>\s*/, '');

// The answers of an OpenAI batch output file, by the custom_id of each line, the index of its prompt. An answer cut off at MAX_TOKENS
// is none: it can end inside the thinking, whose drafts would read as the answer.
function answersOf(text: string, count: number): Answer[] {
  const found: Answer[] = Array.from({ length: count }, () => ({ error: 'the batch gave no answer' }));
  for (const line of text.split('\n')) {
    let row: { custom_id?: unknown; error?: unknown; response?: { status_code?: unknown; body?: { choices?: { finish_reason?: unknown; message?: { content?: unknown } }[]; usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } } } };
    try { row = JSON.parse(line); } catch { continue; }
    const i = Number(row?.custom_id);
    if (!Number.isInteger(i) || i < 0 || i >= count) continue;
    const body = row.response?.body;
    const choice = body?.choices?.[0];
    const content = choice?.message?.content;
    if (row.response?.status_code !== 200 || typeof content !== 'string') { found[i] = { error: `the batch answered ${row.error ? JSON.stringify(row.error).slice(0, 200) : `status ${String(row.response?.status_code)}`}` }; continue; }
    if (choice?.finish_reason === 'length') { found[i] = { error: `the answer ran past ${MAX_TOKENS} tokens` }; continue; }
    const { prompt_tokens: input, completion_tokens: output } = body?.usage ?? {};
    found[i] = { text: answerText(content), tokens: typeof input === 'number' && typeof output === 'number' ? { input, output, cacheWrite: 0 } : null };
  }
  return found;
}

// A session the server holds but the Colab CLI did not save, as after a start that timed out, colab stop -s <name> cannot reach.
const LEFT = 'the account\'s Colab sessions changed; colab sessions lists them, and colab stop -s <name or endpoint> or colab stop --all stops one this run left';

function run(model: string, prompts: string[], env: NodeJS.ProcessEnv = process.env): Answer[] {
  if (!REPO_ID.test(model)) throw new Error(`colab: ${model} is no Hugging Face repo id`);
  if (!prompts.length) return [];
  const file = program('colab', env['PATH']);
  if (!file) throw new Error('colab: the Colab CLI is not on PATH; install google-colab-cli');
  const session = `cedarloom-batch-${randomBytes(4).toString('hex')}`;
  const call = (args: string[], ms: number, input = '') => execFileSync(file, args, { env, input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: ms, killSignal: 'SIGKILL', maxBuffer: 1 << 24, windowsHide: true });
  // One colab call on the session; its error names the call and colab's own message, on one line.
  const colab = (args: string[], ms: number, input = '') => {
    try { call([args[0]!, '-s', session, ...args.slice(1)], ms, input); } catch (e) { throw new Error(`colab ${args[0]}: ${failure(e)}`); }
  };
  // The server's sessions of the account, null where unread: a change after a failed start can be a session no name reaches.
  const listing = () => { try { return call(['sessions'], 2 * MINUTE).trim(); } catch { return null; } };
  const before = listing();
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-batch-'));
  let started = false;
  // A signal must not end the process before finally stops the session: Ctrl-C ends the colab call it reaches, the run fails, and
  // the session stops. shortcut: a SIGTERM to this process alone waits for the running colab call; forward it once runs are async.
  const hold = () => {};
  process.on('SIGINT', hold).on('SIGTERM', hold);
  try {
    writeFileSync(join(dir, 'prompts.jsonl'), prompts.map((content, i) => JSON.stringify({ custom_id: String(i), method: 'POST', url: '/v1/chat/completions', body: { model, messages: [{ role: 'user', content }], max_tokens: MAX_TOKENS } })).join('\n'), { mode: 0o600 });
    const errors: string[] = [];
    for (const gpu of GPUS) {
      try { colab(['new', '--gpu', gpu], 10 * MINUTE); } catch (e) {
        errors.push(`${gpu}: ${(e as Error).message}`);
        // Start no other session while the failed one may hold a GPU.
        if (before === null || listing() !== before) throw new Error(`colab: no session started (${errors.join('; ')}), and ${before === null ? 'colab sessions was unreadable before it' : LEFT}`);
        continue;
      }
      started = true;
      console.error(`colab: session ${session} started on ${gpu}`);
      break;
    }
    if (!started) throw new Error(`colab: no session started (${errors.join('; ')})`);
    colab(['install', `vllm>=0.19.0`], 30 * MINUTE);
    colab(['upload', join(dir, 'prompts.jsonl'), PROMPTS], 10 * MINUTE);
    colab(['exec', '--timeout', String(QUIET_SECONDS)], BATCH_MS, code(model));
    colab(['download', ANSWERS, join(dir, 'answers.jsonl')], 10 * MINUTE);
    return answersOf(readFileSync(join(dir, 'answers.jsonl'), 'utf8'), prompts.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    // A session left running burns units: stop it, and say so where a session stays.
    if (started) try { colab(['stop'], 2 * MINUTE); } catch (e) { console.error(`colab: could not stop session ${session} (${(e as Error).message})`); }
    if (started && before !== null && listing() !== before) console.error(`colab: after session ${session}, ${LEFT}`);
    process.off('SIGINT', hold).off('SIGTERM', hold);
  }
}

// The last line of a failed colab call's error, where a Python CLI puts the message.
const failure = (e: unknown) => ((e as { code?: unknown }).code === 'ETIMEDOUT' ? 'ran past its time limit' : String((e as { stderr?: unknown }).stderr || (e as Error).message).trim().split('\n').at(-1) ?? '');

export const colab: BatchProvider = { name: 'colab', run };

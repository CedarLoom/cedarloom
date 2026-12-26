import { once } from "node:events";
import { text } from "node:stream/consumers";
import { Worker } from "node:worker_threads";
let hung = false;
async function runScript(script, args, input, folder, env = {}) {
  process.chdir(folder);
  const worker = new Worker(new URL(`../${script}`, import.meta.url), { argv: args, env: { ...process.env, ...env }, stdin: script !== "hooks/config.mjs", stdout: true, stderr: true });
  worker.stderr.pipe(process.stderr, { end: false });
  worker.stdin?.end(JSON.stringify(input));
  const limit = AbortSignal.timeout(25e3);
  try {
    const [out, [status]] = await Promise.all([text(worker.stdout), once(worker, "exit", { signal: limit })]);
    if (status !== 0) throw new Error(`it exited with ${status}`);
    return out.trim() ? JSON.parse(out) : {};
  } catch (error) {
    hung = limit.aborted;
    throw hung ? new Error("it did not end within 25 seconds") : error;
  }
}
function endNow() {
  if (process.platform !== "win32") process.execve("/bin/sh", ["sh", "-c", `exit ${process.exitCode ?? 0}`]);
  process.exit();
}
export {
  endNow,
  hung,
  runScript
};

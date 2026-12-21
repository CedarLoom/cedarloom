import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { program } from "../core/git.mjs";
import { stateFolder } from "../core/state.mjs";
import { escaped } from "../core/policy.mjs";
import { FULL_SHA, ID, inFolder, isObject, manifestErrors, NAME, parseExtensionProvider, parseUrl, PROVIDER_CAPABILITIES } from "./manifest.mjs";
import { hasNonFiniteNumber, hasSecretSchema, schemaErrors, validateSchema } from "./schema.mjs";
import { gitStderr, readRegularJsonFile, verifyApprovedFolder, verifyStoreDir } from "./verify.mjs";
const EXT_ENV_ALLOWLIST = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TZ"];
const DEFAULT_TIMEOUT_MS = 3e4;
const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_STDERR_BYTES = 64 * 1024;
const MAX_REPLY_BYTES = 64 * 1024;
const own = (o, key) => Object.hasOwn(o, key) ? o[key] : void 0;
const isStringArray = (v) => Array.isArray(v) && v.every((a) => typeof a === "string");
function safeJson(value, space) {
  return JSON.stringify(value, null, space).replace(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu, (match) => {
    let out = "";
    for (let i = 0; i < match.length; i++) {
      out += `\\u${match.charCodeAt(i).toString(16).padStart(4, "0")}`;
    }
    return out;
  });
}
function resolveLimits(opts) {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputBytes = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(`invalid timeoutMs: ${escaped(String(timeoutMs))}`);
  }
  if (typeof maxOutputBytes !== "number" || !Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 0) {
    throw new Error(`invalid maxOutputBytes: ${escaped(String(maxOutputBytes))}`);
  }
  const env = opts.env ?? process.env;
  const git = program("git", env["PATH"]);
  if (!git) throw new Error("git is in no absolute folder of PATH");
  return { timeoutMs, maxOutputBytes, env, git };
}
function verifyApprovedExtension(store, id, git) {
  const realStore = verifyStoreDir(store);
  if (!realStore) throw new Error(`${id} is not in the store`);
  const parsedRecords = readRegularJsonFile(join(realStore, "extensions.json"), "extensions.json");
  if (parsedRecords === void 0) throw new Error(`${id} is not in the store`);
  if (!isObject(parsedRecords)) throw new Error("extensions.json: must be a JSON object");
  if (!Object.hasOwn(parsedRecords, id)) throw new Error(`${id} is not in the store`);
  const record = parsedRecords[id];
  if (!isObject(record)) throw new Error(`extensions.json: invalid record for ${id}`);
  const source = own(record, "source");
  const commit = own(record, "commit");
  const approved = own(record, "approved");
  const approvedCommit = own(record, "approvedCommit");
  const manifest = own(record, "manifest");
  if (typeof source !== "string" || parseUrl(source) === null || typeof commit !== "string" || !FULL_SHA.test(commit)) {
    throw new Error(`extensions.json: invalid record for ${id}`);
  }
  if (approved !== true || typeof approvedCommit !== "string" || !FULL_SHA.test(approvedCommit) || approvedCommit !== commit) {
    throw new Error(`${id} is not approved at commit ${commit}; run cedarloom ext approve ${id} first`);
  }
  if (!isObject(manifest) || manifestErrors(manifest).length > 0 || own(manifest, "id") !== id) {
    throw new Error(`extensions.json: invalid manifest for ${id}`);
  }
  const storeEntries = readdirSync(realStore);
  const verified = verifyApprovedFolder(realStore, realStore, storeEntries, id, approvedCommit, manifest, git);
  return { ...verified, realStore };
}
function verifyExecutableInFolder(realFolder, approvedCommit, localGit, programRel) {
  if (!inFolder(programRel)) throw new Error(`executable path is not strictly inside the extension folder: ${escaped(programRel)}`);
  let treeEntry;
  try {
    treeEntry = localGit("ls-tree", "-z", approvedCommit, "--", programRel);
  } catch (e) {
    throw new Error(`cannot verify executable ${escaped(programRel)} in approved commit: ${gitStderr(e)}`);
  }
  const treeParts = treeEntry.split("\0").filter(Boolean);
  const blobMatch = treeParts.length === 1 ? /^(100644|100755) blob ([0-9a-f]{40}|[0-9a-f]{64})\t([\s\S]+)$/.exec(treeParts[0]) : null;
  if (!blobMatch || blobMatch[3] !== programRel) {
    throw new Error(`executable ${escaped(programRel)} is not a tracked regular file in approved commit ${approvedCommit}`);
  }
  const parts = programRel.split("/");
  let cur = realFolder;
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].toLowerCase() === ".git") {
      throw new Error(`executable path ${escaped(programRel)} must not enter .git`);
    }
    cur = join(cur, parts[i]);
    let st;
    try {
      st = lstatSync(cur);
    } catch {
      throw new Error(`executable ${escaped(programRel)} does not exist in the extension folder`);
    }
    if (st.isSymbolicLink()) {
      throw new Error(`executable path ${escaped(programRel)} must not traverse a symbolic link`);
    }
    if (i < parts.length - 1) {
      if (!st.isDirectory()) throw new Error(`executable path ${escaped(programRel)} is invalid`);
    } else if (!st.isFile()) {
      throw new Error(`executable ${escaped(programRel)} must be a regular file`);
    }
  }
  const realProgram = realpathSync(resolve(realFolder, programRel));
  if (!realProgram.startsWith(`${realFolder}${sep}`)) {
    throw new Error(`executable ${escaped(programRel)} resolves outside the extension folder`);
  }
  return realProgram;
}
function readExtensionSettings(realStore, id, manifest) {
  const allSettings = readRegularJsonFile(join(realStore, "settings.json"), "settings.json");
  if (allSettings === void 0) return {};
  if (!isObject(allSettings)) throw new Error("settings.json: must be a JSON object");
  if (!Object.hasOwn(allSettings, id)) return {};
  const raw = allSettings[id];
  if (!isObject(raw)) throw new Error(`settings.json: settings for ${id} must be a JSON object`);
  const declared = /* @__PURE__ */ new Map();
  const rawList = own(manifest, "settings");
  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      if (!isObject(item)) continue;
      const name = own(item, "name");
      const schema = own(item, "schema");
      if (typeof name === "string" && isObject(schema)) declared.set(name, schema);
    }
  }
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    const schema = declared.get(key);
    if (!schema) throw new Error(`settings.json: ${id} has undeclared setting ${escaped(key)}`);
    if (hasSecretSchema(schema)) throw new Error(`settings.json: ${id}.${escaped(key)} is marked secret: tokens stay out of extensions`);
    const errs = validateSchema(schema, value);
    if (errs.length) throw new Error(`settings.json: ${id}.${escaped(key)} failed schema:
${errs.map((e) => `  ${e}`).join("\n")}`);
    out[key] = value;
  }
  return out;
}
function buildScrubbedEnv(sourceEnv, extra = {}) {
  const env = { ...extra };
  for (const name of EXT_ENV_ALLOWLIST) {
    const val = sourceEnv[name];
    if (val !== void 0) env[name] = val;
  }
  env["GIT_TERMINAL_PROMPT"] = "0";
  return env;
}
const live = /* @__PURE__ */ new Set();
function stopExtensionRuns() {
  for (const group of live) {
    try {
      process.kill(-group, "SIGKILL");
    } catch {
    }
  }
}
process.on("exit", stopExtensionRuns);
const WATCHDOG = `const [parent, group] = process.argv.slice(1).map(Number);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
setInterval(() => {
  if (!alive(-group)) process.exit();
  if (!alive(parent)) { try { process.kill(-group, 'SIGKILL'); } catch {} process.exit(); }
}, 1000);`;
function spawnExtensionProcess(label, realFolder, realProgram, args, settings, opts) {
  return new Promise((resolveRun, rejectRun) => {
    const env = buildScrubbedEnv(opts.env, opts.extraEnv);
    const child = spawn(realProgram, args, {
      cwd: realFolder,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
      windowsHide: true
    });
    if (child.pid) {
      live.add(child.pid);
      if (opts.onLine) spawn(process.execPath, ["-e", WATCHDOG, String(process.pid), String(child.pid)], { detached: true, stdio: "ignore", env: {} }).on("error", () => {
      }).unref();
    }
    let settled = false;
    let exited = false;
    const stdoutChunks = [];
    let stdoutBytes = 0;
    const stderrChunks = [];
    let stderrBytes = 0;
    const killGroup = () => {
      if (exited || !child.pid) return;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
      }
    };
    const destroyStreams = () => {
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const failRun = (message) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killGroup();
      destroyStreams();
      void opts.stdin?.return?.();
      rejectRun(new Error(message));
    };
    const decoder = new StringDecoder("utf8");
    let inputDone = false;
    let partial = "";
    const lines = (text) => {
      const parts = (partial + text).split("\n");
      partial = parts.pop();
      for (const line of parts) {
        if (settled) return;
        try {
          if (opts.onLine?.(line) && !inputDone) {
            inputDone = true;
            child.stdin.end();
          }
        } catch (e) {
          failRun(e.message);
        }
      }
    };
    const timer = setTimeout(() => {
      failRun(`${label} timed out after ${opts.timeoutMs}ms`);
    }, opts.timeoutMs);
    child.stdin.on("error", () => {
    });
    if (opts.stdin === void 0) child.stdin.end(`${JSON.stringify(settings)}
`);
    else {
      const replies = opts.stdin;
      child.stdin.write(`${JSON.stringify(settings)}
`);
      void (async () => {
        try {
          for (; ; ) {
            const next = await replies.next();
            if (settled || inputDone) return;
            if (next.done) {
              inputDone = true;
              child.stdin.end();
              return;
            }
            if (child.stdin.destroyed) return;
            if (!child.stdin.write(`${next.value}
`)) await new Promise((go) => {
              child.stdin.once("drain", go);
              child.stdin.once("close", go);
            });
          }
        } catch (e) {
          failRun(e.message);
        }
      })();
    }
    child.stdout.on("data", (chunk) => {
      if (settled) return;
      if (stdoutBytes + chunk.length > opts.maxOutputBytes) {
        failRun(`${label} output exceeded ${opts.maxOutputBytes} bytes`);
        return;
      }
      stdoutBytes += chunk.length;
      if (opts.onLine) lines(decoder.write(chunk));
      else stdoutChunks.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      if (settled || stderrBytes >= MAX_STDERR_BYTES) return;
      const room = MAX_STDERR_BYTES - stderrBytes;
      const kept = chunk.length > room ? chunk.subarray(0, room) : chunk;
      stderrBytes += kept.length;
      stderrChunks.push(kept);
    });
    child.on("error", (err) => {
      failRun(`${label} could not start: ${escaped(err.message)}`);
    });
    child.on("exit", () => {
      if (!settled) killGroup();
      exited = true;
      if (child.pid) live.delete(child.pid);
    });
    child.on("close", (code, signal) => {
      if (opts.onLine && code === 0 && signal === null) lines(`${decoder.end()}
`);
      if (settled) return;
      settled = true;
      void opts.stdin?.return?.();
      clearTimeout(timer);
      killGroup();
      resolveRun({
        code,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8").trim()
      });
    });
  });
}
function escapeLines(text) {
  return text.split("\n").map((line) => escaped(line)).join("\n");
}
function grantedCommit(realStore, id, action) {
  const all = readRegularJsonFile(join(realStore, "grants.json"), "grants.json");
  const mine = isObject(all) && Object.hasOwn(all, id) ? all[id] : void 0;
  const commit = isObject(mine) && Object.hasOwn(mine, action) ? mine[action] : void 0;
  return typeof commit === "string" ? commit : void 0;
}
async function runExtensionCommand(store, id, commandName, opts = {}) {
  if (!ID.test(id)) throw new Error(`invalid extension id: ${escaped(id)}`);
  if (!NAME.test(commandName)) throw new Error(`invalid command name: ${escaped(commandName)}`);
  const { timeoutMs, maxOutputBytes, env, git } = resolveLimits(opts);
  const verified = verifyApprovedExtension(store, id, git);
  if (opts.commit !== void 0 && opts.commit !== verified.commit) throw new Error(`${id} is at commit ${verified.commit}, not ${opts.commit}`);
  if (opts.point !== void 0) return runCheck(verified, id, commandName, opts.point, opts, { timeoutMs, maxOutputBytes, env });
  const rawCommands = own(verified.manifest, "commands");
  const rawActions = own(verified.manifest, "actions");
  const commandEntry = Array.isArray(rawCommands) ? rawCommands.find((c) => isObject(c) && own(c, "name") === commandName) : void 0;
  const actionEntry = Array.isArray(rawActions) ? rawActions.find((a) => isObject(a) && own(a, "name") === commandName) : void 0;
  if (isObject(commandEntry) && isObject(actionEntry)) {
    throw new Error(`${id}: ${escaped(commandName)} matches both a command and an action`);
  }
  const kind = isObject(commandEntry) ? "command" : isObject(actionEntry) ? "action" : null;
  const entry = commandEntry ?? actionEntry;
  if (!kind || !isObject(entry)) throw new Error(`${id} has no command or action ${escaped(commandName)}`);
  const askedEachRun = own(entry, "input") !== void 0 || own(entry, "timeout") !== void 0;
  if (kind === "action" && opts.confirmed !== true && (askedEachRun || grantedCommit(verified.realStore, id, commandName) !== verified.commit)) {
    throw new Error(`${id} action ${commandName} runs only on the owner's confirmation (ext run --confirm) or a grant at ${verified.commit} (cedarloom ext grant ${id} ${commandName})`);
  }
  const argv = own(entry, "argv");
  const outputSchema = own(entry, "output");
  if (!isStringArray(argv) || argv.length === 0 || !isObject(outputSchema)) {
    throw new Error(`${id} ${kind} ${commandName} has an invalid manifest entry`);
  }
  const sErrors = schemaErrors(outputSchema);
  if (sErrors.length) {
    throw new Error(`extension ${id} ${kind} ${commandName} output schema is invalid:
${sErrors.map((e) => `  ${e}`).join("\n")}`);
  }
  const extraArgs = [];
  const hasInput = opts.hasInput === true || opts.input !== void 0;
  const rowColumn = kind === "action" ? own(entry, "row") : void 0;
  if (kind === "command") {
    if (hasInput) throw new Error(`extension ${id} command ${commandName} takes no --input`);
    if (opts.row !== void 0) throw new Error(`extension ${id} command ${commandName} takes no --row`);
    if (own(entry, "repos") === true) extraArgs.push(JSON.stringify({ repos: (await import("../watcher/common.mjs")).watchedClones() }));
  } else {
    if (rowColumn === void 0 && opts.row !== void 0) throw new Error(`extension ${id} action ${commandName} acts on no row`);
    if (rowColumn !== void 0 && opts.row === void 0) throw new Error(`extension ${id} action ${commandName} requires --row`);
    const inputSchema = own(entry, "input");
    if (inputSchema === void 0) {
      if (hasInput) throw new Error(`extension ${id} action ${commandName} declares no input schema`);
    } else {
      if (!isObject(inputSchema)) throw new Error(`extension ${id} action ${commandName} input schema is invalid`);
      const inSchemaErrors = schemaErrors(inputSchema);
      if (inSchemaErrors.length) {
        throw new Error(`extension ${id} action ${commandName} input schema is invalid:
${inSchemaErrors.map((e) => `  ${e}`).join("\n")}`);
      }
      if (!hasInput) throw new Error(`extension ${id} action ${commandName} requires --input`);
      const inErrors = validateSchema(inputSchema, opts.input);
      if (inErrors.length) {
        throw new Error(`extension ${id} action ${commandName} input failed schema:
${inErrors.map((e) => `  ${e}`).join("\n")}`);
      }
      if (JSON.stringify(opts.input) === void 0) {
        throw new Error(`extension ${id} action ${commandName} input could not be serialized as JSON`);
      }
      extraArgs.push(JSON.stringify(opts.row === void 0 ? opts.input : { row: opts.row, input: opts.input }));
    }
    if (inputSchema === void 0 && opts.row !== void 0) extraArgs.push(JSON.stringify({ row: opts.row }));
  }
  const realProgram = verifyExecutableInFolder(verified.realFolder, verified.commit, verified.localGit, argv[0]);
  const settings = readExtensionSettings(verified.realStore, id, verified.manifest);
  const label = `extension ${id} ${kind} ${commandName}`;
  const declared = kind === "action" ? own(entry, "timeout") : void 0;
  const long = typeof declared === "number" ? { seconds: declared, reply: own(entry, "reply"), output: void 0 } : null;
  const res = await spawnExtensionProcess(label, verified.realFolder, realProgram, [...argv.slice(1), ...extraArgs], settings, {
    timeoutMs: long && opts.timeoutMs === void 0 ? long.seconds * 1e3 : timeoutMs,
    maxOutputBytes,
    env,
    ...long && isObject(long.reply) && opts.replies ? { stdin: checkedReplies(label, long.reply, opts.replies()) } : {},
    ...long ? { onLine: (line) => (long.output = actionLine(label, line, long.output, long.reply !== void 0, opts.onEvent)) !== void 0 } : {}
  });
  if (res.signal !== null || res.code !== 0) {
    const detail = res.stderr ? `: ${escaped(res.stderr)}` : "";
    throw new Error(`${label} failed (${res.signal ? `signal ${res.signal}` : `exit ${res.code}`})${detail}`);
  }
  let parsed;
  if (long) {
    if (!long.output) throw new Error(`${label} ended without an output line`);
    parsed = long.output.value;
  } else {
    try {
      parsed = JSON.parse(res.stdout);
    } catch (e) {
      throw new Error(`${label} output is not valid JSON: ${escaped(e.message)}`);
    }
  }
  const errs = validateSchema(outputSchema, parsed);
  if (errs.length) {
    throw new Error(`${label} output failed schema:
${errs.map((e) => `  ${e}`).join("\n")}`);
  }
  if (long) opts.onEvent?.({ output: parsed });
  return parsed;
}
async function* checkedReplies(label, schema, lines) {
  for await (const line of lines) {
    if (Buffer.byteLength(line, "utf8") > MAX_REPLY_BYTES) throw new Error(`${label} reply is longer than ${MAX_REPLY_BYTES} bytes`);
    let value;
    try {
      value = JSON.parse(line);
    } catch (e) {
      throw new Error(`${label} reply must be valid JSON${hasSecretSchema(schema) ? "" : `: ${escaped(e.message)}`}`);
    }
    if (hasNonFiniteNumber(value)) throw new Error(`${label} reply must not hold a number too large for JSON`);
    const errs = validateSchema(schema, value);
    if (errs.length) throw new Error(`${label} reply failed schema:
${errs.map((e) => `  ${e}`).join("\n")}`);
    yield safeJson(value);
  }
}
function actionLine(label, line, output, replies, onEvent) {
  if (!line.trim()) return output;
  if (output) throw new Error(`${label} printed a line after its output`);
  let parsed;
  try {
    parsed = JSON.parse(line);
  } catch (e) {
    throw new Error(`${label} printed a line that is not JSON: ${escaped(e.message)}`);
  }
  if (isObject(parsed) && Object.keys(parsed).length === 1) {
    const progress = own(parsed, "progress");
    const ask = own(parsed, "ask");
    if (typeof progress === "string") {
      onEvent?.({ progress });
      return void 0;
    }
    if (typeof ask === "string") {
      if (!replies) throw new Error(`${label} asks, but declares no reply`);
      onEvent?.({ ask });
      return void 0;
    }
    if (Object.hasOwn(parsed, "output")) return { value: parsed["output"] };
  }
  throw new Error(`${label} printed a line other than {"progress": text}, {"ask": text} or {"output": value}`);
}
function checkAt(manifest, id, name, point) {
  const rawChecks = own(manifest, "checks");
  const entry = Array.isArray(rawChecks) ? rawChecks.find((c) => isObject(c) && own(c, "name") === name) : void 0;
  if (!isObject(entry)) throw new Error(`${id} has no check ${escaped(name)}`);
  const points = own(entry, "points");
  if (!Array.isArray(points) || !points.includes(point)) throw new Error(`extension ${id} check ${name} does not run at ${escaped(point)}`);
  return entry;
}
function checkNotAt(ext, point, env = process.env) {
  const step = parseExtensionProvider(ext);
  if (!step) return `${escaped(ext)} is no <extension id>/<check>`;
  try {
    checkAt(verifyApprovedExtension(join(stateFolder(env), "extensions"), step.id, resolveLimits({ env }).git).manifest, step.id, step.provider, point);
    return null;
  } catch (e) {
    return e.message.split("\n")[0] ?? "";
  }
}
async function runCheck(verified, id, name, point, opts, limits) {
  const entry = checkAt(verified.manifest, id, name, point);
  const argv = own(entry, "argv");
  const outputSchema = own(entry, "output");
  if (!isStringArray(argv) || argv.length === 0 || !isObject(outputSchema)) throw new Error(`${id} check ${name} has an invalid manifest entry`);
  const sErrors = schemaErrors(outputSchema);
  if (sErrors.length) throw new Error(`extension ${id} check ${name} output schema is invalid:
${sErrors.map((e) => `  ${e}`).join("\n")}`);
  const serialized = JSON.stringify(opts.input);
  if (serialized === void 0) throw new Error(`extension ${id} check ${name} requires point input`);
  const realProgram = verifyExecutableInFolder(verified.realFolder, verified.commit, verified.localGit, argv[0]);
  const settings = readExtensionSettings(verified.realStore, id, verified.manifest);
  const label = `extension ${id} check ${name}`;
  const dir = mkdtempSync(join(tmpdir(), "cedarloom-check-"));
  let res;
  try {
    const gh = mkdtempSync(join(dir, "gh-"));
    const inputFile = resolve(dir, "input.json");
    writeFileSync(inputFile, serialized, { flag: "wx", mode: 384 });
    res = await spawnExtensionProcess(label, verified.realFolder, realProgram, [...argv.slice(1), inputFile], settings, { ...limits, extraEnv: { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull, GH_CONFIG_DIR: gh } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (res.signal !== null || res.code !== 0) throw new Error(`${label} failed (${res.signal ? `signal ${res.signal}` : `exit ${res.code}`})${res.stderr ? `: ${escaped(res.stderr)}` : ""}`);
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch (e) {
    throw new Error(`${label} output is not valid JSON: ${escaped(e.message)}`);
  }
  const errs = validateSchema(outputSchema, parsed);
  if (errs.length) throw new Error(`${label} output failed schema:
${errs.map((e) => `  ${e}`).join("\n")}`);
  return parsed;
}
const capabilitySchemas = /* @__PURE__ */ new Map();
function providerSchema(capability, subcommand, part) {
  let defs = capabilitySchemas.get(capability);
  if (!defs) {
    defs = JSON.parse(readFileSync(new URL(`../providers/${capability}/extension.schema.json`, import.meta.url), "utf8")).$defs;
    capabilitySchemas.set(capability, defs);
  }
  const schema = own(defs, `${subcommand}.${part}`);
  return isObject(schema) ? schema : void 0;
}
const INPUT_IN_FILE = ["batch"];
async function runExtensionProvider(store, id, providerName, capability, subcommandArgs, opts = {}) {
  if (!ID.test(id)) throw new Error(`invalid extension id: ${escaped(id)}`);
  if (!NAME.test(providerName)) throw new Error(`invalid provider name: ${escaped(providerName)}`);
  if (!PROVIDER_CAPABILITIES.includes(capability)) throw new Error(`invalid capability name: ${escaped(capability)}`);
  if (!isStringArray(subcommandArgs) || subcommandArgs.some((a) => a.includes("\0"))) {
    throw new Error(`invalid provider arguments for ${id}/${providerName}`);
  }
  const subcommand = subcommandArgs[0] ?? "";
  const outputSchema = providerSchema(capability, subcommand, "output");
  if (!outputSchema) throw new Error(`a ${capability} provider has no subcommand ${escaped(subcommand)}`);
  const inputSchema = providerSchema(capability, subcommand, "input");
  if (inputSchema) {
    let input;
    try {
      input = subcommandArgs.length === 2 ? JSON.parse(subcommandArgs[1]) : void 0;
    } catch {
      input = void 0;
    }
    const errs2 = input === void 0 ? ["must be one JSON argument"] : validateSchema(inputSchema, input);
    if (errs2.length) throw new Error(`${capability} ${subcommand} input for ${id}/${providerName}:
${errs2.map((e) => `  ${e}`).join("\n")}`);
  }
  const { timeoutMs, maxOutputBytes, env, git } = resolveLimits(opts);
  const verified = verifyApprovedExtension(store, id, git);
  const rawProviders = own(verified.manifest, "providers");
  const entry = Array.isArray(rawProviders) ? rawProviders.find((p) => isObject(p) && own(p, "name") === providerName) : void 0;
  if (!isObject(entry)) throw new Error(`${id} has no provider ${escaped(providerName)}`);
  if (own(entry, "capability") !== capability) {
    throw new Error(`${id}/${providerName} has capability ${escaped(String(own(entry, "capability")))}, not ${capability}`);
  }
  const argv = own(entry, "argv");
  if (!isStringArray(argv) || argv.length === 0) {
    throw new Error(`${id} provider ${providerName} has an invalid manifest entry`);
  }
  const realProgram = verifyExecutableInFolder(verified.realFolder, verified.commit, verified.localGit, argv[0]);
  const settings = readExtensionSettings(verified.realStore, id, verified.manifest);
  const label = `extension ${id} provider ${providerName}`;
  const dir = inputSchema && INPUT_IN_FILE.includes(capability) ? mkdtempSync(join(tmpdir(), "cedarloom-provider-")) : void 0;
  let res;
  try {
    let args = subcommandArgs;
    if (dir) {
      const inputFile = resolve(dir, "input.json");
      writeFileSync(inputFile, subcommandArgs[1], { flag: "wx", mode: 384 });
      args = [subcommand, inputFile];
    }
    res = await spawnExtensionProcess(label, verified.realFolder, realProgram, [...argv.slice(1), ...args], settings, { timeoutMs, maxOutputBytes, env });
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
  if (res.signal === null && res.code === 3 && capability === "session" && (subcommand === "start" || subcommand === "continue")) {
    const clean = res.stderr ? escapeLines(res.stderr) : "refused start";
    return { status: 3, stderr: clean };
  }
  const cleanupRefusal = res.signal === null && res.code === 1 && capability === "session" && subcommand === "cleanup";
  if (res.signal !== null || res.code !== 0 && !cleanupRefusal) {
    const detail = res.stderr ? `: ${escaped(res.stderr)}` : "";
    throw new Error(`${label} failed (${res.signal ? `signal ${res.signal}` : `exit ${res.code}`})${detail}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch (e) {
    throw new Error(`${label} output is not valid JSON: ${escaped(e.message)}`);
  }
  if (!isObject(parsed)) {
    throw new Error(`${label} output must be a JSON object`);
  }
  const errs = validateSchema(outputSchema, parsed);
  if (errs.length) {
    throw new Error(`${label} output failed schema:
${errs.map((e) => `  ${e}`).join("\n")}`);
  }
  if (cleanupRefusal) {
    if (own(parsed, "removed") !== false) {
      throw new Error(`${label} cleanup exited 1 without removed: false`);
    }
    return { status: 1, output: parsed };
  }
  return { status: 0, output: parsed };
}
export {
  checkNotAt,
  escapeLines,
  runExtensionCommand,
  runExtensionProvider,
  safeJson,
  stopExtensionRuns
};

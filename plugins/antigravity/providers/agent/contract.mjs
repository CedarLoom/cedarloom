import { antigravity } from "./antigravity.mjs";
import { claude } from "./claude.mjs";
import { codex } from "./codex.mjs";
import { opencode } from "./opencode.mjs";
const AGENTS = ["claude", "codex", "antigravity", "opencode"];
const MODELS = ["haiku", "sonnet", "opus", "fable"];
const EFFORTS = ["medium", "high", "xhigh", "max"];
const rank = (c) => MODELS.indexOf(c.model) * EFFORTS.length + EFFORTS.indexOf(c.effort ?? "");
const WORKER_MODES = ["default", "acceptEdits", "auto", "dontAsk", "bypassPermissions"];
const CODEX_EFFORTS = ["medium", "high", "xhigh"];
const OPENCODE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}\/[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const PROVIDERS = { claude, codex, antigravity, opencode };
const agent = (name) => PROVIDERS[name];
const LOW = /(?:^|-)(?:minimal|low)$/i;
const VENDOR_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const UNATTENDED = ["auto", "bypassPermissions"];
const runs = (name, mode) => name === "claude" || AGENTS.includes(name) && UNATTENDED.includes(mode);
function workerOf(values) {
  const { agent: name, "permission-mode": mode, model } = values;
  const effort = values.effort ?? (name === "claude" && model !== void 0 ? "high" : void 0);
  if (!AGENTS.includes(name)) throw new Error(`usage: --agent must be one of ${AGENTS.join(", ")}`);
  const a = name;
  if (mode !== void 0 && !(WORKER_MODES.includes(mode) && runs(a, mode))) throw new Error(`usage: --permission-mode must be one of ${(a === "claude" ? WORKER_MODES : UNATTENDED).join(", ")} for ${a}`);
  const modelOk = a === "claude" ? MODELS.includes(model ?? "") : (a === "opencode" ? OPENCODE_MODEL : VENDOR_MODEL).test(model ?? "");
  if (model !== void 0 && !modelOk) throw new Error(`usage: --model must be ${a === "claude" ? `one of ${MODELS.join(", ")}` : a === "opencode" ? "provider/model of letters, digits, ., _, :, - and /" : "a model name of letters, digits, ., _, : and -"} for ${a}`);
  if (model !== void 0 && a === "antigravity" && LOW.test(model)) throw new Error("usage: --model names an effort below medium");
  if (effort !== void 0 && a === "antigravity") throw new Error("usage: --effort is for claude, codex and opencode: an Antigravity model name holds its effort");
  if (effort !== void 0 && a === "opencode" && !(VENDOR_MODEL.test(effort) && !LOW.test(effort))) throw new Error("usage: --effort must be a variant name of letters, digits, ., _, : and -, not below medium, for opencode");
  if (effort !== void 0 && (a === "claude" || a === "codex") && !(a === "claude" ? EFFORTS : CODEX_EFFORTS).includes(effort)) throw new Error(`usage: --effort must be one of ${(a === "claude" ? EFFORTS : CODEX_EFFORTS).join(", ")} for ${a}`);
  return { agent: a, ...mode === void 0 ? {} : { mode }, ...model === void 0 ? {} : { model }, ...effort === void 0 ? {} : { effort } };
}
export {
  AGENTS,
  CODEX_EFFORTS,
  EFFORTS,
  LOW,
  MODELS,
  OPENCODE_MODEL,
  VENDOR_MODEL,
  WORKER_MODES,
  agent,
  rank,
  runs,
  workerOf
};

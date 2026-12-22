import { escaped } from "../core/policy.mjs";
import { hasSecretSchema, isObject, schemaErrors } from "./schema.mjs";
const ID = /^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])$)[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
const FULL_SHA = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/;
const NAME = /^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$/;
const EXTENSION_PROVIDER = /^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])\/)[a-z][a-z0-9-]{0,62}[a-z0-9]\/(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$/;
function parseExtensionProvider(value) {
  const slash = value.indexOf("/");
  if (slash <= 0 || value.indexOf("/", slash + 1) !== -1) return null;
  const id = value.slice(0, slash);
  const provider = value.slice(slash + 1);
  return ID.test(id) && NAME.test(provider) ? { id, provider } : null;
}
const isExtensionProvider = (value) => typeof value === "string" && parseExtensionProvider(value) !== null;
const PROVIDER_CAPABILITIES = ["session", "notify", "accounts", "batch", "model"];
const VERSION = /^[\x21-\x7e]{1,64}$/;
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const UNSAFE_URL = /[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const SCP_URL = /^[A-Za-z0-9._][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*:[^\s]+$/;
function parseUrl(raw) {
  if (!raw || raw.includes("\\") || UNSAFE_URL.test(raw)) return null;
  if (/^(?:https|ssh|file):\/\//.test(raw)) {
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      return null;
    }
    if (parsed.protocol === "https:") {
      if (raw.includes("?") || raw.includes("#") || (raw.slice("https://".length).split("/")[0] ?? "").includes("%")) return null;
      if (!parsed.hostname || parsed.hostname.startsWith("-") || parsed.username || parsed.password) return null;
      return { url: raw, scheme: "https" };
    }
    if (parsed.protocol === "ssh:") {
      if (raw.includes("?") || raw.includes("#") || parsed.search || parsed.hash || parsed.pathname.length <= 1) return null;
      if (!parsed.hostname || parsed.hostname.startsWith("-") || parsed.hostname.includes("%") || parsed.password || parsed.username.startsWith("-") || parsed.username.includes("%")) return null;
      return { url: raw, scheme: "ssh" };
    }
    if (parsed.protocol === "file:") {
      if (parsed.hostname !== "" && parsed.hostname !== "localhost" || parsed.username || parsed.password || parsed.pathname.length <= 1) return null;
      return { url: raw, scheme: "file" };
    }
    return null;
  }
  if (SCP_URL.test(raw) && !raw.includes("::")) return { url: raw, scheme: "ssh" };
  return null;
}
const VIEW_KINDS = ["table", "list", "stat", "chart", "cards"];
const FLOW_POINTS = ["ready.before", "gate.before", "review.before", "review.findings", "pr.before", "followUp.redCi", "followUp.conflict", "merge.before"];
const RISKS = ["routine", "elevated", "critical"];
const REPO_SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const MAX_WHEN_VALUES = 16;
const UI_SLOTS = {
  "accounts.header": {
    viewKinds: ["stat"],
    rowKey: null,
    settings: true,
    whenKeys: ["provider", "agent", "vendor"],
    roles: []
  },
  "accounts.section": {
    viewKinds: ["table", "list", "stat", "chart", "cards"],
    rowKey: null,
    settings: true,
    whenKeys: ["provider", "agent", "vendor"],
    roles: []
  },
  "accounts.row": {
    viewKinds: [],
    rowKey: "id",
    settings: false,
    whenKeys: ["provider", "agent", "vendor"],
    roles: ["use", "turn-on", "turn-off", "set-limit", "reset-limit", "sign-in", "remove"]
  },
  "home.widgets": {
    viewKinds: ["table", "list", "stat", "chart", "cards"],
    rowKey: null,
    settings: false,
    whenKeys: [],
    roles: []
  },
  "board.toolbar": {
    viewKinds: ["stat"],
    rowKey: null,
    settings: false,
    whenKeys: ["repo"],
    roles: []
  },
  "task.detail": {
    viewKinds: ["table", "list", "stat", "chart", "cards"],
    rowKey: null,
    settings: false,
    whenKeys: ["repo", "risk", "status"],
    roles: []
  },
  "settings.section": {
    viewKinds: ["table", "list", "stat", "chart", "cards"],
    rowKey: null,
    settings: true,
    whenKeys: ["repo"],
    roles: []
  }
};
const SLOT_IDS = Object.keys(UI_SLOTS);
const VIEW_SLOTS = SLOT_IDS.filter((s) => UI_SLOTS[s].viewKinds.length > 0);
const SETTING_SLOTS = SLOT_IDS.filter((s) => UI_SLOTS[s].settings);
function isUiSlot(value) {
  return typeof value === "string" && Object.hasOwn(UI_SLOTS, value);
}
const WHEN_VALUE_RULES = {
  provider: [(v) => NAME.test(v) || EXTENSION_PROVIDER.test(v), "must be a provider name or <extension>/<provider>"],
  agent: [(v) => NAME.test(v), "must be an agent name (1 to 64 lower-case letters, digits and hyphens)"],
  vendor: [(v) => NAME.test(v), "must be a vendor name (1 to 64 lower-case letters, digits and hyphens)"],
  repo: [(v) => REPO_SLUG.test(v) && !v.includes(".."), "must be an owner/repo slug"],
  risk: [(v) => RISKS.includes(v), `must be one of ${RISKS.join(", ")}`],
  status: [(v) => NAME.test(v), "must be a status name (1 to 64 lower-case letters, digits and hyphens)"]
};
const POINTS = {
  commands: ["description", "argv", "output"],
  views: ["kind", "command"],
  actions: ["description", "argv", "output"],
  settings: ["description", "schema"],
  providers: ["capability", "argv"],
  agentPlugins: ["path"],
  checks: ["points", "argv", "output"]
};
const REFRESH_MINUTES = [5, 1440];
const ACTION_TIMEOUT_SECONDS = [1, 3600];
const OPTIONAL_POINTS = {
  commands: ["repos"],
  views: ["slot", "refresh"],
  actions: ["view", "slot", "when", "input", "row", "role", "timeout", "reply"],
  settings: ["slot"]
};
const own = (o, key) => Object.hasOwn(o, key) ? o[key] : void 0;
const descriptionRule = (v) => typeof v === "string" && v.length > 0 && v.length <= 300 && v.trim().length > 0 && !UNSAFE_TEXT.test(v);
const inFolder = (v) => typeof v === "string" && v.length > 0 && !UNSAFE_TEXT.test(v) && !v.includes("\\") && !v.startsWith("/") && !/^[A-Za-z]:/.test(v) && !v.endsWith("/") && v.split("/").every((part) => part.length > 0 && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
const argvRule = (v) => Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === "string" && !s.includes("\0")) && inFolder(v[0]);
const pointsRule = (v) => Array.isArray(v) && v.length > 0 && v.every((p) => typeof p === "string" && FLOW_POINTS.includes(p)) && new Set(v).size === v.length;
const validNames = (list) => {
  const out = /* @__PURE__ */ new Set();
  if (!Array.isArray(list)) return out;
  for (const entry of list) {
    if (!isObject(entry)) continue;
    const name = own(entry, "name");
    if (typeof name === "string" && NAME.test(name)) out.add(name);
  }
  return out;
};
const tableViews = (manifest) => {
  const views = own(manifest, "views");
  return new Set(Array.isArray(views) ? views.flatMap((v) => isObject(v) && own(v, "kind") === "table" && typeof own(v, "name") === "string" ? [own(v, "name")] : []) : []);
};
const RULES = {
  description: [descriptionRule, "must be one non-blank line of 1 to 300 characters with no control or format characters"],
  argv: [argvRule, "must be a program in the extension folder (a relative path with no . or .. segment) and its arguments"],
  output: [isObject, "must be a JSON Schema object"],
  input: [isObject, "must be a JSON Schema object"],
  schema: [isObject, "must be a JSON Schema object"],
  kind: [(v) => typeof v === "string" && VIEW_KINDS.includes(v), `must be one of ${VIEW_KINDS.join(", ")}`],
  command: [(v, m) => typeof v === "string" && validNames(own(m, "commands")).has(v), "must name one of the extension's commands"],
  view: [(v, m) => typeof v === "string" && validNames(own(m, "views")).has(v), "must name one of the extension's views"],
  capability: [(v) => typeof v === "string" && PROVIDER_CAPABILITIES.includes(v), `must be one of ${PROVIDER_CAPABILITIES.join(", ")}`],
  path: [inFolder, "must be a folder in the extension folder (a relative path with no . or .. segment)"],
  points: [pointsRule, `must be a non-empty list of unique flow point names (${FLOW_POINTS.join(", ")})`],
  row: [(v, m, e) => descriptionRule(v) && tableViews(m).has(own(e, "view")), "must name a column of a table view: the action's view must be of kind table, and the column 1 to 300 characters with no control or format characters"]
};
const shown = (key) => escaped(key.length > 60 ? `${key.slice(0, 60)}...` : key);
const unknown = (o, allowed, at) => Object.keys(o).filter((k) => !k.startsWith("//") && !allowed.includes(k)).map((k) => `${at}${shown(k)}: not a key here`);
function whenErrors(value, spec, at) {
  if (!isObject(value)) return [`${at}when: must be a JSON object`];
  if (spec.whenKeys.length === 0) return [`${at}when: slot supports no when keys`];
  const keys = Object.keys(value).filter((k) => !k.startsWith("//"));
  if (keys.length === 0) return [`${at}when: must have at least one condition`];
  const errors = [];
  for (const key of keys) {
    if (!spec.whenKeys.includes(key)) {
      errors.push(`${at}when.${shown(key)}: not a valid key for this slot (allowed: ${spec.whenKeys.join(", ")})`);
      continue;
    }
    const [validValue, rule] = WHEN_VALUE_RULES[key];
    const raw = own(value, key);
    if (typeof raw === "string") {
      if (!validValue(raw)) errors.push(`${at}when.${key}: ${rule}`);
    } else if (Array.isArray(raw)) {
      if (raw.length === 0 || raw.length > MAX_WHEN_VALUES) {
        errors.push(`${at}when.${key}: must be a string or list of 1 to ${MAX_WHEN_VALUES} unique values`);
      } else if (!raw.every((item) => typeof item === "string" && validValue(item))) {
        errors.push(`${at}when.${key}: every item ${rule}`);
      } else if (new Set(raw).size !== raw.length) {
        errors.push(`${at}when.${key}: duplicate values are not allowed`);
      }
    } else {
      errors.push(`${at}when.${key}: ${rule} (or a non-empty list of them)`);
    }
  }
  return errors;
}
const SECRET_ONLY_IN_REPLY = 'only a reply may be marked secret, with "writeOnly": true: an input reaches the command line and an output is shown';
const SECRET_REPLY_KEYS = /* @__PURE__ */ new Set(["type", "writeOnly", "minLength", "maxLength", "pattern", "title", "description"]);
const SECRET_REPLY = 'a secret reply must be a string marked "writeOnly": true on the reply itself, with no keywords but minLength, maxLength, pattern, title and description';
function secretReplyError(reply) {
  if (!hasSecretSchema(reply)) return null;
  const texts = ["title", "description"].every((key) => reply[key] === void 0 || typeof reply[key] === "string");
  const keys = Object.keys(reply).every((key) => SECRET_REPLY_KEYS.has(key) || key.startsWith("//"));
  const plain = reply["writeOnly"] === true && reply["type"] === "string" && texts && keys;
  return plain ? null : SECRET_REPLY;
}
function manifestErrors(manifest) {
  if (!isObject(manifest)) return ["the manifest must be a JSON object"];
  const errors = unknown(manifest, ["id", "version", "description", ...Object.keys(POINTS)], "");
  const id = own(manifest, "id");
  if (typeof id !== "string" || !ID.test(id)) errors.push("id: must be 2 to 64 lower-case letters, digits and hyphens, starting with a letter, not ending with a hyphen, and no device name such as con");
  const version = own(manifest, "version");
  if (typeof version !== "string" || !VERSION.test(version)) errors.push("version: must be 1 to 64 non-whitespace printable ASCII characters");
  if (!descriptionRule(own(manifest, "description"))) errors.push("description: must be one non-blank line of 1 to 300 characters with no control or format characters");
  const commandNames = validNames(own(manifest, "commands"));
  for (const [point, keys] of Object.entries(POINTS)) {
    const list = own(manifest, point);
    if (list === void 0) continue;
    if (!Array.isArray(list)) {
      errors.push(`${point}: must be a list`);
      continue;
    }
    const optKeys = OPTIONAL_POINTS[point] ?? [];
    const seen = /* @__PURE__ */ new Set();
    const roles = /* @__PURE__ */ new Set();
    list.forEach((entry, i) => {
      const at = `${point}[${i}].`;
      if (!isObject(entry)) {
        errors.push(`${point}[${i}]: must be an object`);
        return;
      }
      errors.push(...unknown(entry, ["name", ...keys, ...optKeys], at));
      const name = own(entry, "name");
      if (typeof name !== "string" || !NAME.test(name)) errors.push(`${at}name: must be 1 to 64 lower-case letters, digits and hyphens, starting with a letter and not ending with a hyphen`);
      else if (seen.has(name)) errors.push(`${at}name: ${name} comes twice in ${point}`);
      else {
        seen.add(name);
        if (point === "actions" && commandNames.has(name)) errors.push(`${at}name: ${name} collides with a command of the same name`);
      }
      for (const key of keys) {
        const [valid, rule] = RULES[key];
        const value = own(entry, key);
        if (!valid(value, manifest, entry)) {
          errors.push(`${at}${key}: ${value === void 0 ? "missing" : rule}`);
        } else if (point === "settings" && key === "schema") {
          if (hasSecretSchema(value)) errors.push(`${at}schema: secret settings are not allowed: tokens stay out of extensions`);
          else for (const err of schemaErrors(value)) errors.push(`${at}schema: ${err}`);
        } else if (key === "output" && hasSecretSchema(value)) {
          errors.push(`${at}output: ${SECRET_ONLY_IN_REPLY}`);
        }
      }
      if (point === "commands") {
        const repos = own(entry, "repos");
        if (repos !== void 0 && repos !== true) errors.push(`${at}repos: must be true, or left out`);
      } else if (point === "views") {
        const refresh = own(entry, "refresh");
        if (refresh !== void 0 && !(Number.isInteger(refresh) && refresh >= REFRESH_MINUTES[0] && refresh <= REFRESH_MINUTES[1])) {
          errors.push(`${at}refresh: must be a whole number of minutes from ${REFRESH_MINUTES[0]} to ${REFRESH_MINUTES[1]}`);
        }
        const slot = own(entry, "slot");
        if (slot !== void 0) {
          if (!isUiSlot(slot) || UI_SLOTS[slot].viewKinds.length === 0) {
            errors.push(`${at}slot: must be one of ${VIEW_SLOTS.join(", ")}`);
          } else {
            const spec = UI_SLOTS[slot];
            const kind = own(entry, "kind");
            if (typeof kind === "string" && VIEW_KINDS.includes(kind) && !spec.viewKinds.includes(kind)) {
              errors.push(`${at}slot: slot ${slot} accepts only view kind ${spec.viewKinds.join(", ")}`);
            }
          }
        }
      } else if (point === "settings") {
        const slot = own(entry, "slot");
        if (slot !== void 0) {
          if (!isUiSlot(slot) || !UI_SLOTS[slot].settings) errors.push(`${at}slot: must be one of ${SETTING_SLOTS.join(", ")}`);
        }
      } else if (point === "actions") {
        const viewVal = own(entry, "view");
        const slotVal = own(entry, "slot");
        const hasView = viewVal !== void 0;
        const hasSlot = slotVal !== void 0;
        const validSlot = isUiSlot(slotVal);
        const spec = validSlot ? UI_SLOTS[slotVal] : null;
        if (!hasView && !hasSlot) {
          errors.push(`${at}view: must set either view or slot`);
        } else if (hasView && hasSlot) {
          errors.push(`${at}slot: cannot set both view and slot`);
        }
        if (hasView) {
          const [valid, rule] = RULES["view"];
          if (!valid(viewVal, manifest, entry)) errors.push(`${at}view: ${rule}`);
        }
        if (hasSlot && !validSlot) {
          errors.push(`${at}slot: must be one of ${SLOT_IDS.join(", ")}`);
        }
        const whenVal = own(entry, "when");
        if (whenVal !== void 0) {
          if (!hasSlot) errors.push(`${at}when: requires slot`);
          else if (spec) errors.push(...whenErrors(whenVal, spec, at));
        }
        const rowVal = own(entry, "row");
        if (hasSlot) {
          if (validSlot && spec) {
            if (spec.rowKey === null) {
              if (rowVal !== void 0) errors.push(`${at}row: slot ${slotVal} is not a row slot`);
            } else if (rowVal === void 0) {
              errors.push(`${at}row: required for row slot ${slotVal} (must be ${spec.rowKey})`);
            } else if (rowVal !== spec.rowKey) {
              errors.push(`${at}row: must be ${spec.rowKey} for slot ${slotVal}`);
            }
          }
        } else if (rowVal !== void 0) {
          const [valid, rule] = RULES["row"];
          if (!valid(rowVal, manifest, entry)) errors.push(`${at}row: ${rule}`);
        }
        const roleVal = own(entry, "role");
        if (roleVal !== void 0) {
          const allowed = spec?.roles ?? [];
          if (!allowed.length) errors.push(`${at}role: requires a slot whose actions take a role (accounts.row)`);
          else if (typeof roleVal !== "string" || !allowed.includes(roleVal)) errors.push(`${at}role: must be one of ${allowed.join(", ")}`);
          else if (roles.has(roleVal)) errors.push(`${at}role: ${roleVal} comes twice in actions`);
          else roles.add(roleVal);
        }
        const inputVal = own(entry, "input");
        if (inputVal !== void 0) {
          const [valid, rule] = RULES["input"];
          if (!valid(inputVal, manifest, entry)) errors.push(`${at}input: ${rule}`);
          else if (hasSecretSchema(inputVal)) errors.push(`${at}input: ${SECRET_ONLY_IN_REPLY}`);
          else for (const err of schemaErrors(inputVal)) errors.push(`${at}input: ${err}`);
        }
        const timeoutVal = own(entry, "timeout");
        if (timeoutVal !== void 0 && !(Number.isInteger(timeoutVal) && timeoutVal >= ACTION_TIMEOUT_SECONDS[0] && timeoutVal <= ACTION_TIMEOUT_SECONDS[1])) {
          errors.push(`${at}timeout: must be a whole number of seconds from ${ACTION_TIMEOUT_SECONDS[0]} to ${ACTION_TIMEOUT_SECONDS[1]}`);
        }
        const replyVal = own(entry, "reply");
        if (replyVal !== void 0) {
          if (timeoutVal === void 0) errors.push(`${at}reply: requires timeout`);
          if (!isObject(replyVal)) errors.push(`${at}reply: must be a JSON Schema object`);
          else {
            for (const err of schemaErrors(replyVal)) errors.push(`${at}reply: ${err}`);
            const secret = secretReplyError(replyVal);
            if (secret !== null) errors.push(`${at}reply: ${secret}`);
          }
        }
      }
    });
  }
  return errors;
}
function contributions(manifest) {
  const out = {};
  for (const point of Object.keys(POINTS)) {
    const list = own(manifest, point);
    if (!Array.isArray(list) || !list.length) continue;
    const names = list.flatMap((e) => {
      if (!isObject(e)) return [];
      const name = own(e, "name");
      return typeof name === "string" ? [name] : [];
    });
    if (names.length) out[point] = names;
  }
  return out;
}
export {
  EXTENSION_PROVIDER,
  FULL_SHA,
  ID,
  NAME,
  PROVIDER_CAPABILITIES,
  contributions,
  descriptionRule,
  inFolder,
  isExtensionProvider,
  isObject,
  manifestErrors,
  parseExtensionProvider,
  parseUrl
};

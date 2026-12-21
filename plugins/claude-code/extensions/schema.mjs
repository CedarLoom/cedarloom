import { createRequire } from "node:module";
import { escaped } from "../core/policy.mjs";
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const MAX_DEPTH = 32;
const MAX_NODES = 1e3;
const MAX_SCHEMA_BYTES = 64 * 1024;
const MAX_VALUE_DEPTH = 128;
const MAX_UNIQUE_ITEMS = 256;
const METADATA_KEYS = /* @__PURE__ */ new Set(["title", "description", "default", "examples", "$comment", "writeOnly"]);
const VALIDATION_KEYS = /* @__PURE__ */ new Set([
  "type",
  "const",
  "enum",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "pattern",
  "minItems",
  "maxItems",
  "uniqueItems",
  "prefixItems",
  "items",
  "required",
  "properties",
  "patternProperties",
  "additionalProperties",
  "minProperties",
  "maxProperties",
  "allOf",
  "anyOf",
  "oneOf",
  "not"
]);
const SCALAR_TYPES = /* @__PURE__ */ new Set(["string", "number", "integer", "boolean", "null"]);
const own = (o, key) => Object.hasOwn(o, key) ? o[key] : void 0;
const regex = (pattern) => {
  try {
    return new RegExp(pattern, "u");
  } catch {
    return null;
  }
};
function clean(schema, path, depth, state, problems) {
  if (depth > MAX_DEPTH) {
    problems.push({ path, message: `schema nesting exceeds ${MAX_DEPTH} levels` });
    return void 0;
  }
  if (!isObject(schema)) {
    problems.push({ path, message: "schema must be a JSON object" });
    return void 0;
  }
  if (++state.nodes > MAX_NODES) {
    if (state.nodes === MAX_NODES + 1) problems.push({ path, message: `schema has more than ${MAX_NODES} subschemas` });
    return void 0;
  }
  const out = [];
  const sub = (value, at) => clean(value, at, depth + 1, state, problems);
  const list = (value, at) => Array.isArray(value) ? value.map((item, i) => sub(item, `${at}[${i}]`)) : (problems.push({ path: at, message: "must be an array of schemas" }), void 0);
  const map = (value, at) => isObject(value) ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sub(v, `${at}.${escaped(k)}`)])) : (problems.push({ path: at, message: "must be an object of schemas" }), void 0);
  for (const [key, value] of Object.entries(schema)) {
    if (key.startsWith("//") || key === "$id" || key === "$schema") continue;
    if (!METADATA_KEYS.has(key) && !VALIDATION_KEYS.has(key)) {
      problems.push({ path, message: `unsupported JSON Schema keyword ${escaped(key)}` });
      continue;
    }
    const at = `${path}.${key}`;
    if (key === "pattern" && typeof value === "string" && !regex(value)) problems.push({ path: at, message: "must be a regular expression in Unicode mode" });
    if (key === "patternProperties" && isObject(value)) {
      for (const name of Object.keys(value)) if (!regex(name)) problems.push({ path: `${at}.${escaped(name)}`, message: "must be a regular expression in Unicode mode" });
    }
    if (key === "prefixItems" || key === "allOf" || key === "anyOf" || key === "oneOf") out.push([key, list(value, at)]);
    else if (key === "properties" || key === "patternProperties") out.push([key, map(value, at)]);
    else if (key === "items" || key === "additionalProperties") out.push([key, typeof value === "boolean" ? value : sub(value, at)]);
    else if (key === "not") out.push([key, sub(value, at)]);
    else out.push([key, value]);
  }
  const unique = own(schema, "uniqueItems") === true;
  const items = own(schema, "items");
  const scalar = isObject(items) && (typeof items["type"] === "string" ? SCALAR_TYPES.has(items["type"]) : Array.isArray(items["type"]) && items["type"].every((t) => typeof t === "string" && SCALAR_TYPES.has(t)));
  const maxItems = own(schema, "maxItems");
  if (unique && Object.hasOwn(schema, "prefixItems")) problems.push({ path: `${path}.uniqueItems`, message: "cannot go with prefixItems" });
  else if (unique && !scalar && !(typeof maxItems === "number" && maxItems <= MAX_UNIQUE_ITEMS)) {
    problems.push({ path: `${path}.uniqueItems`, message: `needs items of a scalar type, or maxItems of at most ${MAX_UNIQUE_ITEMS}` });
  }
  return Object.fromEntries(out);
}
function toDecimal(n) {
  const [coeff = "0", expPart = "0"] = Math.abs(n).toExponential().split("e");
  const [intPart = "0", fracPart = ""] = coeff.split(".");
  return { mantissa: BigInt(`${intPart}${fracPart}`.replace(/^0+/, "") || "0"), exp: Number(expPart) - fracPart.length };
}
function isMultipleOf(value, divisor) {
  if (!Number.isFinite(value) || !Number.isFinite(divisor) || divisor <= 0) return false;
  if (value === 0) return true;
  const v = toDecimal(value);
  const d = toDecimal(divisor);
  const minExp = Math.min(v.exp, d.exp);
  if (v.exp - minExp > 1e3 || d.exp - minExp > 1e3) return false;
  return v.mantissa * 10n ** BigInt(v.exp - minExp) % (d.mantissa * 10n ** BigInt(d.exp - minExp)) === 0n;
}
const load = createRequire(import.meta.url);
function engine() {
  const Ajv2020 = load("ajv/dist/2020.js").default;
  const ajv = new Ajv2020({
    // validateSchema is off because compile() below checks the meta-schema first, for each error's place: always call it before compile.
    strict: true,
    validateSchema: false,
    strictTypes: false,
    strictRequired: false,
    strictTuples: false,
    allErrors: true,
    ownProperties: true,
    validateFormats: false,
    $data: false,
    useDefaults: false,
    coerceTypes: false,
    removeAdditional: false,
    addUsedSchema: false,
    code: { source: false, optimize: false }
  });
  ajv.removeKeyword("multipleOf");
  const multipleOf = (schema, data) => {
    const ok = isMultipleOf(data, schema);
    multipleOf.errors = ok ? null : [{ keyword: "multipleOf", params: { multipleOf: schema }, message: `must be multiple of ${schema}` }];
    return ok;
  };
  multipleOf.errors = null;
  ajv.addKeyword({ keyword: "multipleOf", type: "number", schemaType: "number", errors: true, validate: multipleOf });
  return ajv;
}
const compiled = /* @__PURE__ */ new Map();
function compile(schema) {
  const problems = [];
  const copy = clean(schema, "$", 0, { nodes: 0 }, problems);
  let text = "";
  try {
    text = JSON.stringify(copy) ?? "";
  } catch {
    problems.push({ path: "$", message: "schema is too deeply nested to read" });
  }
  if (Buffer.byteLength(text) > MAX_SCHEMA_BYTES) problems.push({ path: "$", message: `schema is larger than ${MAX_SCHEMA_BYTES} bytes` });
  if (problems.length) return { errors: problems.map(({ path, message }) => `${path}: ${message}`) };
  const known = compiled.get(text);
  if (known) return known;
  let result;
  try {
    const ajv = engine();
    if (ajv.validateSchema(copy) !== true) result = { errors: [...new Set((ajv.errors ?? []).map((e) => `${located(e.instancePath ?? "", copy)}: ${escaped(e.message ?? e.keyword)}`))] };
    else result = { check: ajv.compile(copy) };
  } catch (error) {
    result = { errors: [`$: ${escaped((error.message || "schema cannot be compiled").split("\n")[0] ?? "")}`] };
  }
  if (compiled.size >= 64) compiled.clear();
  compiled.set(text, result);
  return result;
}
function schemaErrors(schema) {
  const result = compile(schema);
  return "errors" in result ? result.errors : [];
}
function hasSecretSchema(schema, depth = 0) {
  if (depth > MAX_DEPTH || !isObject(schema)) return false;
  if (own(schema, "writeOnly") === true || own(schema, "secret") === true || own(schema, "x-secret") === true) return true;
  const format = own(schema, "format");
  if (typeof format === "string" && format.toLowerCase() === "password") return true;
  for (const key of ["items", "additionalProperties", "not"]) {
    const sub = own(schema, key);
    if (isObject(sub) && hasSecretSchema(sub, depth + 1)) return true;
  }
  for (const key of ["prefixItems", "allOf", "anyOf", "oneOf"]) {
    const list = own(schema, key);
    if (Array.isArray(list) && list.some((sub) => hasSecretSchema(sub, depth + 1))) return true;
  }
  for (const key of ["properties", "patternProperties"]) {
    const map = own(schema, key);
    if (isObject(map) && Object.values(map).some((sub) => hasSecretSchema(sub, depth + 1))) return true;
  }
  return false;
}
function tooDeep(value) {
  const stack = [[value, 1]];
  while (stack.length) {
    const [item, depth] = stack.pop();
    if (item === null || typeof item !== "object") continue;
    if (depth > MAX_VALUE_DEPTH) return true;
    for (const child of Object.values(item)) stack.push([child, depth + 1]);
  }
  return false;
}
function located(pointer, value) {
  let at = value;
  return pointer.split("/").slice(1).reduce((path, part) => {
    const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
    const into = Array.isArray(at);
    at = isObject(at) || into ? at[key] : void 0;
    return into ? `${path}[${key}]` : `${path}.${escaped(key)}`;
  }, "$");
}
function validateSchema(schema, value) {
  const result = compile(schema);
  if ("errors" in result) return result.errors;
  if (tooDeep(value)) return [`$: value nesting exceeds ${MAX_VALUE_DEPTH} levels`];
  try {
    if (result.check(value)) return [];
  } catch (error) {
    return [`$: the value could not be checked (${escaped((error.message || "failed").split("\n")[0] ?? "")})`];
  }
  const found = [...new Set((result.check.errors ?? []).map((e) => {
    const extra = e.keyword === "additionalProperties" && typeof e.params["additionalProperty"] === "string" ? ` ${escaped(e.params["additionalProperty"])}` : "";
    return `${located(e.instancePath ?? "", value)}: ${escaped(e.message ?? e.keyword)}${extra}`;
  }))];
  return found.length ? found : ["$: does not match the schema"];
}
function hasNonFiniteNumber(value) {
  if (typeof value === "number") return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some(hasNonFiniteNumber);
  if (isObject(value)) return Object.values(value).some(hasNonFiniteNumber);
  return false;
}
export {
  hasNonFiniteNumber,
  hasSecretSchema,
  isObject,
  schemaErrors,
  validateSchema
};

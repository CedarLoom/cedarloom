// Zero-dependency fail-closed JSON Schema validator for extension output and setting schemas (Draft 7 / 2020-12 core keywords).
// Validates the entire schema tree first so unsupported keywords (such as $ref) or malformed rules fail closed even on untaken branches.
import { escaped } from '../watcher/policy.mjs';

export const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

const MAX_DEPTH = 32;
const JSON_TYPES = new Set(['null', 'boolean', 'integer', 'number', 'string', 'array', 'object']);
// writeOnly marks a secret: only a long-running action's reply may carry it (manifest.mts), and the app masks its field.
const METADATA_KEYS = new Set(['$schema', '$id', 'title', 'description', 'default', 'examples', '$comment', 'writeOnly']);
const VALIDATION_KEYS = new Set([
  'type', 'const', 'enum',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'minLength', 'maxLength', 'pattern',
  'minItems', 'maxItems', 'uniqueItems', 'prefixItems', 'items',
  'required', 'properties', 'patternProperties', 'additionalProperties', 'minProperties', 'maxProperties',
  'allOf', 'anyOf', 'oneOf', 'not',
]);

const own = (o: Record<string, unknown>, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isNonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function compileRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, 'u');
  } catch {
    try {
      return new RegExp(pattern);
    } catch {
      return null;
    }
  }
}

// JSON Schema value equality with a depth cap: -0 equals 0, arrays compare element-wise, plain objects compare own keys.
// Returns 'too-deep' when nesting exceeds MAX_DEPTH so callers fail closed without throwing RangeError.
function jsonEqual(a: unknown, b: unknown, depth = 0): boolean | 'too-deep' {
  if (depth > MAX_DEPTH) return 'too-deep';
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const eq = jsonEqual(a[i], b[i], depth + 1);
      if (eq !== true) return eq;
    }
    return true;
  }
  if (isObject(a) && isObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
      if (!Object.hasOwn(b, k)) return false;
      const eq = jsonEqual(a[k], b[k], depth + 1);
      if (eq !== true) return eq;
    }
    return true;
  }
  return false;
}

// Canonical depth-capped serialization for O(n) uniqueItems checks (sorted own keys, -0 normalized to 0).
function canonicalKey(v: unknown, depth = 0): string | null {
  if (depth > MAX_DEPTH) return null;
  if (v === null) return 'null';
  if (typeof v === 'number') return Number.isFinite(v) ? (Object.is(v, -0) ? '0' : JSON.stringify(v)) : `#${v}`;
  if (typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) {
    const parts: string[] = [];
    for (const item of v) {
      const key = canonicalKey(item, depth + 1);
      if (key === null) return null;
      parts.push(key);
    }
    return `[${parts.join(',')}]`;
  }
  if (isObject(v)) {
    const keys = Object.keys(v).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const parts: string[] = [];
    for (const k of keys) {
      const key = canonicalKey(v[k], depth + 1);
      if (key === null) return null;
      parts.push(`${JSON.stringify(k)}:${key}`);
    }
    return `{${parts.join(',')}}`;
  }
  return null;
}

// Exact decimal representation { mantissa, exp } where value === mantissa * 10^exp, for overflow-free exact multipleOf checks.
function toDecimal(n: number): { mantissa: bigint; exp: number } {
  const s = Math.abs(n).toExponential();
  const [coeff = '0', expPart = '0'] = s.split('e');
  const [intPart = '0', fracPart = ''] = coeff.split('.');
  const digits = `${intPart}${fracPart}`.replace(/^0+/, '') || '0';
  const exp = Number(expPart) - fracPart.length;
  return { mantissa: BigInt(digits), exp };
}

function isMultipleOf(value: number, divisor: number): boolean {
  if (!Number.isFinite(value) || !Number.isFinite(divisor) || divisor <= 0) return false;
  if (value === 0) return true;
  const v = toDecimal(value);
  const d = toDecimal(divisor);
  const minExp = Math.min(v.exp, d.exp);
  const vShift = v.exp - minExp;
  const dShift = d.exp - minExp;
  // Guard against absurd exponent gaps (e.g. 1e308 vs 1e-308 -> 616 digits, which BigInt handles effortlessly; cap at 1000).
  if (vShift > 1000 || dShift > 1000) return false;
  const vScaled = v.mantissa * (10n ** BigInt(vShift));
  const dScaled = d.mantissa * (10n ** BigInt(dShift));
  return dScaled !== 0n && vScaled % dScaled === 0n;
}

function matchesType(value: unknown, expected: string): boolean {
  if (expected === 'null') return value === null;
  if (expected === 'boolean') return typeof value === 'boolean';
  if (expected === 'integer') return typeof value === 'number' && Number.isInteger(value);
  if (expected === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (expected === 'string') return typeof value === 'string';
  if (expected === 'array') return Array.isArray(value);
  if (expected === 'object') return isObject(value);
  return false;
}

function checkSchemaNode(schema: unknown, path: string, depth: number, errors: string[]): void {
  if (depth > MAX_DEPTH) {
    errors.push(`${path}: schema nesting exceeds ${MAX_DEPTH} levels`);
    return;
  }
  if (!isObject(schema)) {
    errors.push(`${path}: schema must be a JSON object`);
    return;
  }
  for (const key of Object.keys(schema)) {
    if (key.startsWith('//') || METADATA_KEYS.has(key) || VALIDATION_KEYS.has(key)) continue;
    errors.push(`${path}: unsupported JSON Schema keyword ${escaped(key)}`);
  }
  const writeOnly = own(schema, 'writeOnly');
  if (writeOnly !== undefined && typeof writeOnly !== 'boolean') errors.push(`${path}.writeOnly: must be a boolean`);

  const type = own(schema, 'type');
  if (type !== undefined) {
    if (typeof type === 'string') {
      if (!JSON_TYPES.has(type)) errors.push(`${path}.type: invalid type ${escaped(type)}`);
    } else if (Array.isArray(type) && type.length > 0 && type.every((t) => typeof t === 'string' && JSON_TYPES.has(t))) {
      // valid type list
    } else {
      errors.push(`${path}.type: must be a valid JSON Schema type or non-empty list of types`);
    }
  }

  const en = own(schema, 'enum');
  if (en !== undefined && (!Array.isArray(en) || en.length === 0)) {
    errors.push(`${path}.enum: must be a non-empty array`);
  }

  for (const key of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'] as const) {
    const val = own(schema, key);
    if (val !== undefined && !isFiniteNumber(val)) errors.push(`${path}.${key}: must be a finite number`);
  }
  const mult = own(schema, 'multipleOf');
  if (mult !== undefined && (!isFiniteNumber(mult) || mult <= 0)) {
    errors.push(`${path}.multipleOf: must be a positive finite number`);
  }

  for (const key of ['minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties'] as const) {
    const val = own(schema, key);
    if (val !== undefined && !isNonNegInt(val)) errors.push(`${path}.${key}: must be a non-negative integer`);
  }

  const pat = own(schema, 'pattern');
  if (pat !== undefined && (typeof pat !== 'string' || compileRegex(pat) === null)) {
    errors.push(`${path}.pattern: must be a valid regular expression string`);
  }

  const uniqueItems = own(schema, 'uniqueItems');
  if (uniqueItems !== undefined && typeof uniqueItems !== 'boolean') {
    errors.push(`${path}.uniqueItems: must be a boolean`);
  }

  const prefixItems = own(schema, 'prefixItems');
  if (prefixItems !== undefined) {
    if (!Array.isArray(prefixItems)) {
      errors.push(`${path}.prefixItems: must be an array of schemas`);
    } else {
      prefixItems.forEach((sub, i) => checkSchemaNode(sub, `${path}.prefixItems[${i}]`, depth + 1, errors));
    }
  }

  const items = own(schema, 'items');
  if (items !== undefined && typeof items !== 'boolean') {
    if (!isObject(items)) errors.push(`${path}.items: must be a schema object or boolean`);
    else checkSchemaNode(items, `${path}.items`, depth + 1, errors);
  }

  const required = own(schema, 'required');
  if (required !== undefined && (!Array.isArray(required) || !required.every((r) => typeof r === 'string'))) {
    errors.push(`${path}.required: must be an array of strings`);
  }

  const properties = own(schema, 'properties');
  if (properties !== undefined) {
    if (!isObject(properties)) {
      errors.push(`${path}.properties: must be an object of schemas`);
    } else {
      for (const [k, sub] of Object.entries(properties)) {
        checkSchemaNode(sub, `${path}.properties.${escaped(k)}`, depth + 1, errors);
      }
    }
  }

  const patternProperties = own(schema, 'patternProperties');
  if (patternProperties !== undefined) {
    if (!isObject(patternProperties)) {
      errors.push(`${path}.patternProperties: must be an object of regex to schema`);
    } else {
      for (const [p, sub] of Object.entries(patternProperties)) {
        if (compileRegex(p) === null) errors.push(`${path}.patternProperties.${escaped(p)}: invalid regular expression`);
        checkSchemaNode(sub, `${path}.patternProperties.${escaped(p)}`, depth + 1, errors);
      }
    }
  }

  const additionalProperties = own(schema, 'additionalProperties');
  if (additionalProperties !== undefined && typeof additionalProperties !== 'boolean') {
    if (!isObject(additionalProperties)) errors.push(`${path}.additionalProperties: must be a schema object or boolean`);
    else checkSchemaNode(additionalProperties, `${path}.additionalProperties`, depth + 1, errors);
  }

  for (const key of ['allOf', 'anyOf', 'oneOf'] as const) {
    const list = own(schema, key);
    if (list !== undefined) {
      if (!Array.isArray(list) || list.length === 0) {
        errors.push(`${path}.${key}: must be a non-empty array of schemas`);
      } else {
        list.forEach((sub, i) => checkSchemaNode(sub, `${path}.${key}[${i}]`, depth + 1, errors));
      }
    }
  }

  const not = own(schema, 'not');
  if (not !== undefined) checkSchemaNode(not, `${path}.not`, depth + 1, errors);
}

// Validates the schema tree itself, returning all structural or unsupported-keyword errors.
export function schemaErrors(schema: unknown): string[] {
  const errors: string[] = [];
  checkSchemaNode(schema, '$', 0, errors);
  return errors;
}

// Returns true if any node in a JSON Schema tree marks a value as secret (writeOnly, secret, x-secret, or format: password).
export function hasSecretSchema(schema: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH || !isObject(schema)) return false;
  if (own(schema, 'writeOnly') === true || own(schema, 'secret') === true || own(schema, 'x-secret') === true) return true;
  const format = own(schema, 'format');
  if (typeof format === 'string' && format.toLowerCase() === 'password') return true;
  for (const key of ['items', 'additionalProperties', 'not'] as const) {
    const sub = own(schema, key);
    if (isObject(sub) && hasSecretSchema(sub, depth + 1)) return true;
  }
  for (const key of ['prefixItems', 'allOf', 'anyOf', 'oneOf'] as const) {
    const list = own(schema, key);
    if (Array.isArray(list) && list.some((sub) => hasSecretSchema(sub, depth + 1))) return true;
  }
  for (const key of ['properties', 'patternProperties'] as const) {
    const map = own(schema, key);
    if (isObject(map) && Object.values(map).some((sub) => hasSecretSchema(sub, depth + 1))) return true;
  }
  return false;
}

function validateNode(schema: Record<string, unknown>, value: unknown, path: string, depth: number, errors: string[]): void {
  if (depth > MAX_DEPTH) {
    errors.push(`${path}: value nesting exceeds ${MAX_DEPTH} levels`);
    return;
  }

  const type = own(schema, 'type');
  if (typeof type === 'string') {
    if (!matchesType(value, type)) errors.push(`${path}: expected ${type}`);
  } else if (Array.isArray(type)) {
    const types = type as string[];
    if (!types.some((t) => matchesType(value, t))) errors.push(`${path}: expected one of ${types.join(', ')}`);
  }

  if (Object.hasOwn(schema, 'const')) {
    const eq = jsonEqual(value, schema['const'], depth);
    if (eq === 'too-deep') errors.push(`${path}: value nesting exceeds ${MAX_DEPTH} levels`);
    else if (!eq) errors.push(`${path}: must equal const value`);
  }

  const en = own(schema, 'enum');
  if (Array.isArray(en)) {
    let matched = false;
    let tooDeep = false;
    for (const item of en) {
      const eq = jsonEqual(value, item, depth);
      if (eq === 'too-deep') { tooDeep = true; break; }
      if (eq) { matched = true; break; }
    }
    if (tooDeep) errors.push(`${path}: value nesting exceeds ${MAX_DEPTH} levels`);
    else if (!matched) errors.push(`${path}: must be one of the allowed enum values`);
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    const min = own(schema, 'minimum');
    if (isFiniteNumber(min) && value < min) errors.push(`${path}: must be >= ${min}`);
    const max = own(schema, 'maximum');
    if (isFiniteNumber(max) && value > max) errors.push(`${path}: must be <= ${max}`);
    const exMin = own(schema, 'exclusiveMinimum');
    if (isFiniteNumber(exMin) && value <= exMin) errors.push(`${path}: must be > ${exMin}`);
    const exMax = own(schema, 'exclusiveMaximum');
    if (isFiniteNumber(exMax) && value >= exMax) errors.push(`${path}: must be < ${exMax}`);
    const mult = own(schema, 'multipleOf');
    if (isFiniteNumber(mult) && !isMultipleOf(value, mult)) errors.push(`${path}: must be a multiple of ${mult}`);
  }

  if (typeof value === 'string') {
    const len = Array.from(value).length;
    const minLen = own(schema, 'minLength');
    if (isNonNegInt(minLen) && len < minLen) errors.push(`${path}: length must be >= ${minLen}`);
    const maxLen = own(schema, 'maxLength');
    if (isNonNegInt(maxLen) && len > maxLen) errors.push(`${path}: length must be <= ${maxLen}`);
    const pat = own(schema, 'pattern');
    if (typeof pat === 'string') {
      const re = compileRegex(pat);
      if (!re || !re.test(value)) errors.push(`${path}: does not match pattern ${escaped(pat)}`);
    }
  }

  if (Array.isArray(value)) {
    const minItems = own(schema, 'minItems');
    if (isNonNegInt(minItems) && value.length < minItems) errors.push(`${path}: must have at least ${minItems} items`);
    const maxItems = own(schema, 'maxItems');
    if (isNonNegInt(maxItems) && value.length > maxItems) errors.push(`${path}: must have at most ${maxItems} items`);
    if (own(schema, 'uniqueItems') === true) {
      const seen = new Set<string>();
      for (const item of value) {
        const key = canonicalKey(item, depth + 1);
        if (key === null) {
          errors.push(`${path}: value nesting exceeds ${MAX_DEPTH} levels`);
          break;
        }
        if (seen.has(key)) {
          errors.push(`${path}: items must be unique`);
          break;
        }
        seen.add(key);
      }
    }
    const prefixItems = own(schema, 'prefixItems');
    const prefixCount = Array.isArray(prefixItems) ? prefixItems.length : 0;
    if (Array.isArray(prefixItems)) {
      for (let i = 0; i < Math.min(prefixItems.length, value.length); i++) {
        validateNode(prefixItems[i] as Record<string, unknown>, value[i], `${path}[${i}]`, depth + 1, errors);
      }
    }
    const items = own(schema, 'items');
    if (items === false) {
      if (value.length > prefixCount) errors.push(`${path}: unexpected items after index ${prefixCount - 1}`);
    } else if (isObject(items)) {
      for (let i = prefixCount; i < value.length; i++) {
        validateNode(items, value[i], `${path}[${i}]`, depth + 1, errors);
      }
    }
  }

  if (isObject(value)) {
    const keys = Object.keys(value);
    const minProps = own(schema, 'minProperties');
    if (isNonNegInt(minProps) && keys.length < minProps) errors.push(`${path}: must have at least ${minProps} properties`);
    const maxProps = own(schema, 'maxProperties');
    if (isNonNegInt(maxProps) && keys.length > maxProps) errors.push(`${path}: must have at most ${maxProps} properties`);

    const required = own(schema, 'required');
    if (Array.isArray(required)) {
      for (const reqKey of required as string[]) {
        if (!Object.hasOwn(value, reqKey)) errors.push(`${path}: missing required property ${escaped(reqKey)}`);
      }
    }

    const properties = own(schema, 'properties');
    const propsObj = isObject(properties) ? properties : undefined;
    const patternProperties = own(schema, 'patternProperties');
    const compiledPatterns: [RegExp, Record<string, unknown>][] = [];
    if (isObject(patternProperties)) {
      for (const [p, sub] of Object.entries(patternProperties)) {
        const re = compileRegex(p);
        if (re && isObject(sub)) compiledPatterns.push([re, sub]);
      }
    }
    const additionalProperties = own(schema, 'additionalProperties');

    for (const k of keys) {
      let matched = false;
      const propSchema = propsObj && Object.hasOwn(propsObj, k) ? propsObj[k] : undefined;
      if (isObject(propSchema)) {
        matched = true;
        validateNode(propSchema, value[k], `${path}.${escaped(k)}`, depth + 1, errors);
      }
      for (const [re, sub] of compiledPatterns) {
        if (re.test(k)) {
          matched = true;
          validateNode(sub, value[k], `${path}.${escaped(k)}`, depth + 1, errors);
        }
      }
      if (!matched && additionalProperties !== undefined) {
        if (additionalProperties === false) {
          errors.push(`${path}.${escaped(k)}: additional property not allowed`);
        } else if (isObject(additionalProperties)) {
          validateNode(additionalProperties, value[k], `${path}.${escaped(k)}`, depth + 1, errors);
        }
      }
    }
  }

  const allOf = own(schema, 'allOf');
  if (Array.isArray(allOf)) {
    for (const sub of allOf as Record<string, unknown>[]) {
      validateNode(sub, value, path, depth + 1, errors);
    }
  }

  const anyOf = own(schema, 'anyOf');
  if (Array.isArray(anyOf)) {
    const ok = (anyOf as Record<string, unknown>[]).some((sub) => {
      const subErrs: string[] = [];
      validateNode(sub, value, path, depth + 1, subErrs);
      return subErrs.length === 0;
    });
    if (!ok) errors.push(`${path}: did not match any schema in anyOf`);
  }

  const oneOf = own(schema, 'oneOf');
  if (Array.isArray(oneOf)) {
    let hits = 0;
    for (const sub of oneOf as Record<string, unknown>[]) {
      const subErrs: string[] = [];
      validateNode(sub, value, path, depth + 1, subErrs);
      if (subErrs.length === 0) hits += 1;
    }
    if (hits !== 1) errors.push(`${path}: expected exactly one schema in oneOf to match, matched ${hits}`);
  }

  const not = own(schema, 'not');
  if (isObject(not)) {
    const subErrs: string[] = [];
    validateNode(not, value, path, depth + 1, subErrs);
    if (subErrs.length === 0) errors.push(`${path}: must not match the schema in not`);
  }
}

// Validates schema first (fail-closed) and then checks value against it. Empty list means valid.
export function validateSchema(schema: unknown, value: unknown): string[] {
  const sErrors = schemaErrors(schema);
  if (sErrors.length) return sErrors;
  const errors: string[] = [];
  validateNode(schema as Record<string, unknown>, value, '$', 0, errors);
  return errors;
}

// Whether a JSON value holds a number JSON cannot carry (1e999 parses as Infinity), which no schema check refuses.
export function hasNonFiniteNumber(value: unknown): boolean {
  if (typeof value === 'number') return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some(hasNonFiniteNumber);
  if (isObject(value)) return Object.values(value).some(hasNonFiniteNumber);
  return false;
}

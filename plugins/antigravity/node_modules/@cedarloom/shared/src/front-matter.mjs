import { isMap, isNode, isScalar, isSeq, LineCounter, parseDocument, visit } from "yaml";
const FRONT_MATTER = /^---\n(?:---(?:\n|$)|([\s\S]*?)\n---(?:\n|$))/;
const record = () => /* @__PURE__ */ Object.create(null);
function readFrontMatter(text) {
  const match = FRONT_MATTER.exec(text.replace(/\r\n/g, "\n"));
  if (!match) return { error: "front matter missing", line: null };
  const lineCounter = new LineCounter();
  const doc = parseDocument(match[1] ?? "", { lineCounter, uniqueKeys: true });
  const fail = (message, offset) => {
    const keys = isMap(doc.contents) ? doc.contents.items.flatMap(({ key }) => isScalar(key) && key.range && key.range[0] <= offset ? [key.range[0]] : []) : [];
    return { error: `front matter: ${message}`, line: lineCounter.linePos(keys.at(-1) ?? offset).line + 1 };
  };
  const problem = doc.errors[0] ?? doc.warnings[0];
  if (problem) return fail((problem.message.split("\n")[0] ?? "").replace(/ at line \d+, column \d+:?$/, ""), problem.pos[0]);
  let alias;
  visit(doc, { Alias(_key, node) {
    alias = node.range?.[0] ?? 0;
    return visit.BREAK;
  } });
  if (alias !== void 0) return fail("an alias is not supported", alias);
  const fm = { data: record(), lines: record(), written: record() };
  if (doc.contents === null) return fm;
  if (!isMap(doc.contents)) return fail('is not a map of "key: value"', doc.contents.range?.[0] ?? 0);
  for (const { key, value } of doc.contents.items) {
    if (!isScalar(key) || typeof key.value !== "string") return fail("a key is not a string", isScalar(key) ? key.range?.[0] ?? 0 : 0);
    const at = key.range?.[0] ?? 0;
    try {
      fm.data[key.value] = isNode(value) ? value.toJS(doc) : null;
    } catch (e) {
      return fail(e.message, at);
    }
    fm.lines[key.value] = lineCounter.linePos(at).line + 1;
    fm.written[key.value] = isScalar(value) ? value.type ?? "PLAIN" : isMap(value) ? "MAP" : isSeq(value) ? "SEQ" : "PLAIN";
  }
  return fm;
}
const frontMatter = (text) => {
  const fm = readFrontMatter(text);
  return "error" in fm ? null : fm.data;
};
function flag(data, key) {
  const value = data[key];
  if (value === void 0) return void 0;
  if (typeof value !== "boolean") throw new Error(`${key} must be a bare true or false, not ${String(value)}`);
  return value;
}
export {
  FRONT_MATTER,
  flag,
  frontMatter,
  readFrontMatter
};

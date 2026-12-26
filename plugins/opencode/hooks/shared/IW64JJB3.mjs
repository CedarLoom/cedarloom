// node_modules/@cedarloom/shared/src/redact.mjs
var START = String.raw`(?:(?<![A-Za-z0-9_])|(?<=\\[nrtbf]|\\u00[0-9a-fA-F]{2}))`;
var VALUE = "[A-Za-z0-9._~+/=-]";
var SECRET = String.raw`(?:(?=${VALUE}*?(?:[0-9+]|=(?!${VALUE})))|(?<=authorization(?:\\?["'\x60])?\s*[=:]\s*(?:\\?["'\x60])?\w+ ))`;
var SHAPES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[redacted]"],
  [new RegExp(`${START}(?:gh[pousr]_|github_pat_|glpat-|gldt-|glrt-|xox[abprs]-|sk-ant-|sk-proj-|sk-|AKIA|ASIA|AIza|npm_|pypi-)[A-Za-z0-9_-]{16,}`, "g"), "[redacted]"],
  [new RegExp(`${START}eyJ[\\w-]{8,}\\.eyJ[\\w-]{8,}\\.[\\w-]{8,}`, "g"), "[redacted]"],
  [new RegExp(`${START}(Bearer|Basic|token) ${SECRET}${VALUE}{16,}`, "gi"), "$1 [redacted]"],
  [/(:\/\/[^\s:/@"'\\]+:)[^\s@/"'\\]+@/g, "$1[redacted]@"]
];
var ASSIGNED = /\b([A-Za-z0-9_.-]*(?:token|secret|passw(?:or)?d|api[_-]?key|private[_-]?key|credential)[A-Za-z0-9_.-]*(?:\\?["'])?\s*[=:]\s*(?:\\?["'])?)[^\s"',;\\]{6,}/gi;
var redactShapes = (text) => SHAPES.reduce((t, [shape, to]) => t.replace(shape, to), text);
var redact = (text) => redactShapes(text).replace(ASSIGNED, "$1[redacted]");

export {
  redact
};

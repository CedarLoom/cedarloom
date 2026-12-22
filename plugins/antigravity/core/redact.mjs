const START = String.raw`(?:(?<![A-Za-z0-9_])|(?<=\\[nrtbf]|\\u00[0-9a-fA-F]{2}))`;
const SHAPES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[redacted]"],
  [new RegExp(`${START}(?:gh[pousr]_|github_pat_|glpat-|gldt-|glrt-|xox[abprs]-|sk-ant-|sk-proj-|sk-|AKIA|ASIA|AIza|npm_|pypi-)[A-Za-z0-9_-]{16,}`, "g"), "[redacted]"],
  [new RegExp(`${START}eyJ[\\w-]{8,}\\.eyJ[\\w-]{8,}\\.[\\w-]{8,}`, "g"), "[redacted]"],
  [new RegExp(`${START}(Bearer|Basic|token) [A-Za-z0-9._~+/=-]{16,}`, "gi"), "$1 [redacted]"],
  [/(:\/\/[^\s:/@"'\\]+:)[^\s@/"'\\]+@/g, "$1[redacted]@"]
];
const ASSIGNED = /\b([A-Za-z0-9_.-]*(?:token|secret|passw(?:or)?d|api[_-]?key|private[_-]?key|credential)[A-Za-z0-9_.-]*(?:\\?["'])?\s*[=:]\s*(?:\\?["'])?)[^\s"',;\\]{6,}/gi;
const redact = (text) => SHAPES.reduce((t, [shape, to]) => t.replace(shape, to), text).replace(ASSIGNED, "$1[redacted]");
export {
  redact
};

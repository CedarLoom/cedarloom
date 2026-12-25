// Text with each secret that has a recognizable shape replaced by [redacted]: a forge, cloud, chat or model-vendor token, a bearer
// token, a JSON web token, a private key block, and the value of a NAME=value or NAME: value whose name says token, secret, password
// or key. A secret with no such shape stays: the redaction narrows a leak, it does not close one.
// Where a token may start: after a non-word character, or after a JSON escape (\n, \t, \u000a) whose letter would hide the boundary.
const START = String.raw`(?:(?<![A-Za-z0-9_])|(?<=\\[nrtbf]|\\u00[0-9a-fA-F]{2}))`;
// What tells a value after Bearer, Basic or token from a word or a path: a digit, a + or the = that ends Base64. After Authorization: any value counts.
const VALUE = '[A-Za-z0-9._~+/=-]';
const SECRET = String.raw`(?:(?=${VALUE}*?(?:[0-9+]|=(?!${VALUE})))|(?<=authorization(?:\\?["'\x60])?\s*[=:]\s*(?:\\?["'\x60])?\w+ ))`;
const SHAPES: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[redacted]'],
  [new RegExp(`${START}(?:gh[pousr]_|github_pat_|glpat-|gldt-|glrt-|xox[abprs]-|sk-ant-|sk-proj-|sk-|AKIA|ASIA|AIza|npm_|pypi-)[A-Za-z0-9_-]{16,}`, 'g'), '[redacted]'],
  [new RegExp(`${START}eyJ[\\w-]{8,}\\.eyJ[\\w-]{8,}\\.[\\w-]{8,}`, 'g'), '[redacted]'],
  [new RegExp(`${START}(Bearer|Basic|token) ${SECRET}${VALUE}{16,}`, 'gi'), '$1 [redacted]'],
  [/(:\/\/[^\s:/@"'\\]+:)[^\s@/"'\\]+@/g, '$1[redacted]@'],
];
const ASSIGNED = /\b([A-Za-z0-9_.-]*(?:token|secret|passw(?:or)?d|api[_-]?key|private[_-]?key|credential)[A-Za-z0-9_.-]*(?:\\?["'])?\s*[=:]\s*(?:\\?["'])?)[^\s"',;\\]{6,}/gi;

// Text with the secrets of a shape of their own replaced, and each NAME=value left as written: for text that holds code and prose, where
// a name such as token is no sign of a secret.
export const redactShapes = (text: string): string => SHAPES.reduce((t, [shape, to]) => t.replace(shape, to), text);
export const redact = (text: string): string => redactShapes(text).replace(ASSIGNED, '$1[redacted]');

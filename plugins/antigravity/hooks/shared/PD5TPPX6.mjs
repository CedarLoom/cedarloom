// node_modules/@cedarloom/shared/src/codex-cache.mjs
import { readdirSync } from "node:fs";
var SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
var order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function identifiers(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const [x, y] = [a[i], b[i]];
    if (x === void 0 || y === void 0) return x === void 0 ? -1 : 1;
    const [nx, ny] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    const [vx, vy] = [x.replace(/^0+(?=\d)/, ""), y.replace(/^0+(?=\d)/, "")];
    const c = nx !== ny ? nx ? -1 : 1 : nx ? vx.length - vy.length || order(vx, vy) : order(x, y);
    if (c) return c;
  }
  return 0;
}
function compareVersions(a, b) {
  const [x, y] = [SEMVER.exec(a), SEMVER.exec(b)];
  if (!x || !y) return order(a, b);
  return identifiers(x.slice(1, 4), y.slice(1, 4)) || (x[4] === void 0 ? y[4] === void 0 ? 0 : 1 : y[4] === void 0 ? -1 : identifiers(x[4].split("."), y[4].split("."))) || identifiers(x[5]?.split(".") ?? [], y[5]?.split(".") ?? []);
}
function codexVersions(cache) {
  let names;
  try {
    names = readdirSync(cache, { withFileTypes: true }).filter((e) => e.isDirectory() && /^[\w.+-]+$/.test(e.name) && !/^\.\.?$/.test(e.name)).map((e) => e.name);
  } catch {
    return [];
  }
  return names.sort((a, b) => Number(b === "local") - Number(a === "local") || compareVersions(b, a));
}

export {
  codexVersions
};

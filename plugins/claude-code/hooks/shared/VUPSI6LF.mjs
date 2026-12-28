import {
  OWNER_KINDS,
  OWNER_KIND_NAMES
} from "./3WGFYQCQ.mjs";
import {
  ISSUE_PROVIDERS,
  REPOSITORY_PROVIDERS
} from "./QXCSOE7H.mjs";

// node_modules/@cedarloom/providers/src/tracker/rights.mjs
var lackedRights = /* @__PURE__ */ new Map();
var rightsText = (token, rights) => `the token in ${token} lacks the right ${[...rights].join(", ")}: make one with every right https://github.com/CedarLoom/cedarloom/blob/main/docs/providers/index.md#gitea-and-forgejo names, put it in the place of the old one, then run cedarloom restart`;

// node_modules/@cedarloom/config/src/policy.mjs
var OWNER_ONLY = OWNER_KIND_NAMES.flatMap((kind) => OWNER_KINDS[kind].paths);
var OWNER_ONLY_NAMES = OWNER_KIND_NAMES.flatMap((kind) => OWNER_KINDS[kind].names);
var RATE_LIMIT = /API rate limit (already )?exceeded|secondary rate limit|was submitted too quickly|HTTP 429/i;
var PROVIDER_ENV = Object.fromEntries([...Object.entries(REPOSITORY_PROVIDERS), ...Object.entries(ISSUE_PROVIDERS)].map(([name, p]) => [name, p.env]));
var keep = (map, key, value) => {
  map.delete(key);
  map.set(key, value);
  for (const old of map.keys()) {
    if (map.size <= 500) break;
    map.delete(old);
  }
  return value;
};

export {
  RATE_LIMIT,
  keep,
  lackedRights,
  rightsText
};

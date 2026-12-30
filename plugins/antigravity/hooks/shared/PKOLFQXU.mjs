// node_modules/@cedarloom/shared/src/ranks.mjs
var RISKS = ["low", "medium", "high", "critical"];
var belowHigh = (risk) => RISKS.indexOf(risk) < RISKS.indexOf("high");
var RECHECKS = ["never", "blocking", "always"];
var ANSWERS = ["allow", "notify", "ask"];
var EFFORT_ORDER = ["low", "medium", "high", "xhigh", "max"];
var SIZES = ["S", "M", "L"];
var AUTONOMY = ["none", "low", "medium", "high", "full"];
var ASKS_FROM = { none: "low", low: "medium", medium: "high", high: "critical", full: null };
var PROJECT_LEVELS = AUTONOMY.filter((l) => l !== "full");
var loosestAsking = (risk) => PROJECT_LEVELS.findLast((l) => ASKS_FROM[l] === risk);
var rankOf = (value, list) => list.indexOf(value);

export {
  RISKS,
  belowHigh,
  RECHECKS,
  ANSWERS,
  EFFORT_ORDER,
  SIZES,
  AUTONOMY,
  ASKS_FROM,
  PROJECT_LEVELS,
  loosestAsking,
  rankOf
};

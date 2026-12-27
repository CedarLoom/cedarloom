// node_modules/@cedarloom/shared/src/ranks.mjs
var RISKS = ["low", "medium", "high", "critical"];
var OLD_RISKS = { routine: "medium", elevated: "high" };
var storedRisk = (value) => Object.hasOwn(OLD_RISKS, String(value)) ? OLD_RISKS[String(value)] : value;
var RECHECKS = ["never", "blocking", "always"];
var ANSWERS = ["allow", "notify", "ask"];
var SIZES = ["S", "M", "L"];
var AUTONOMY = ["none", "low", "medium", "high", "full"];
var ASKS_FROM = { none: "low", low: "medium", medium: "high", high: "critical", full: null };
var PROJECT_LEVELS = AUTONOMY.filter((l) => l !== "full");
var loosestAsking = (risk) => PROJECT_LEVELS.findLast((l) => ASKS_FROM[l] === risk);
var rankOf = (value, list) => list.indexOf(value);

export {
  RISKS,
  OLD_RISKS,
  storedRisk,
  RECHECKS,
  ANSWERS,
  SIZES,
  AUTONOMY,
  ASKS_FROM,
  PROJECT_LEVELS,
  loosestAsking,
  rankOf
};

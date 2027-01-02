// node_modules/@cedarloom/shared/src/is-object.mjs
var isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

export {
  isObject
};

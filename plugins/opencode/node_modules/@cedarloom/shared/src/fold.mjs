const fold = (text) => text.normalize("NFKC").toLowerCase().toUpperCase().toLowerCase();
const diskFold = (path) => process.platform === "linux" ? path : fold(path);
export {
  diskFold,
  fold
};

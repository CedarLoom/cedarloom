// Plain JavaScript with plain syntax: each bin imports this file, or the copy its build ships in dist, before it loads
// any other code, so an old Node.js reaches the version check.
const parts = (version) => version.split('.').map(Number);

const below = (version, bound) => {
  for (let index = 0; index < 3; index += 1) {
    const found = version[index] || 0;
    const limit = bound[index] || 0;
    if (found !== limit) return found < limit;
  }
  return false;
};

/**
 * Whether a Node.js version lies in an engines.node range made of "||"-separated sets of ">=" and "<" comparators,
 * such as ">=22.18 <23 || >=24.3", with missing minor and patch numbers read as 0, as npm reads them.
 */
export const nodeSupported = (version, range) =>
  range.split('||').some((set) =>
    set
      .trim()
      .split(/\s+/)
      .every((comparator) => {
        const lower = comparator.startsWith('>=');
        const under = below(parts(version), parts(comparator.slice(lower ? 2 : 1)));
        return lower ? !under : under;
      }),
  );

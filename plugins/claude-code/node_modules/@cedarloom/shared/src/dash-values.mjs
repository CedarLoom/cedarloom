function dashValues(args, options) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const next = args[i + 1];
    if (arg === "--") return [...out, ...args.slice(i)];
    if (/^-[^-]/.test(arg)) return [...out, "--", ...args.slice(i)];
    if (arg.startsWith("--") && !arg.includes("=") && options[arg.slice(2)]?.type === "string" && next !== void 0 && next.startsWith("-") && !next.startsWith("--")) {
      out.push(`${arg}=${next}`);
      i++;
    } else out.push(arg);
  }
  return out;
}
export {
  dashValues
};

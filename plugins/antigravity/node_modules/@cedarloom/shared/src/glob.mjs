function globMatcher(glob) {
  const steps = [];
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      i++;
      if (glob[i + 1] === "/") {
        i++;
        steps.push("dirs");
      } else steps.push("all");
    } else steps.push(c === "*" ? "name" : c === "?" ? "one" : { char: c });
  }
  const enter = (states, i) => {
    for (; ; i++) {
      const id = steps[i] === "dirs" ? -1 - i : i;
      if (states.has(id)) return;
      states.add(id);
      if (i === steps.length || typeof steps[i] === "object" || steps[i] === "one") return;
    }
  };
  return (path) => {
    let states = /* @__PURE__ */ new Set();
    enter(states, 0);
    for (const c of path.split("")) {
      const next = /* @__PURE__ */ new Set();
      for (const id of states) {
        if (id < 0) {
          next.add(id);
          if (c === "/") enter(next, -id);
          continue;
        }
        const step = steps[id];
        if (step === void 0) continue;
        if (typeof step === "object") {
          if (step.char === c) enter(next, id + 1);
        } else if (step === "one") {
          if (c !== "/") enter(next, id + 1);
        } else if (step === "all" || c !== "/") enter(next, id);
      }
      if (!next.size) return false;
      states = next;
    }
    return states.has(steps.length);
  };
}
export {
  globMatcher
};

import {
  AGENT_LINE,
  byAgent
} from "./AADOYIYQ.mjs";
import {
  AFTER_LIMIT,
  RATE_LIMIT,
  hostPauses,
  keep
} from "./ZCV6IKZD.mjs";
import {
  NO_BRANCH_YET,
  ownPath,
  tagPattern
} from "./4MRRK6OZ.mjs";
import {
  HOSTED,
  PROVIDERS,
  REPOSITORY_GONE,
  after,
  anyOf,
  originOf,
  parseExtensionProvider,
  status,
  visibilityOf
} from "./4OY62NYT.mjs";
import {
  GITHUB_NAME,
  UNKNOWN_EDITOR,
  azureConfig,
  escaped,
  executable,
  firstHttps,
  giteaBase,
  githubHost,
  githubOrigin,
  gitlabBase,
  linearHost,
  noRules,
  onGithub,
  statusDetail,
  watcherEnv
} from "./XJBSLQNR.mjs";

// node_modules/@cedarloom/providers/src/registry.mjs
import { createRequire } from "node:module";

// node_modules/@cedarloom/providers/src/tracker/github/editors.mjs
var actorLogin = (actor) => {
  if (!actor || typeof actor.login !== "string" || !actor.login) return null;
  return actor["__typename"] === "Bot" && !actor.login.endsWith("[bot]") ? `${actor.login}[bot]` : actor.login;
};
var EDITS = "userContentEdits(first: 100) { pageInfo { hasNextPage } nodes { editor { __typename login } } }";
var editorsIn = (edits) => !edits || edits.pageInfo.hasNextPage ? [UNKNOWN_EDITOR] : edits.nodes.map((e) => ({ author: actorLogin(e?.editor), association: "NONE" }));
var ITEM_EDITS = `${EDITS} timelineItems(itemTypes: [RENAMED_TITLE_EVENT], first: 100) { pageInfo { hasNextPage } nodes { ... on RenamedTitleEvent { actor { __typename login } } } }`;
var itemEditors = (item) => {
  const renames = item?.timelineItems;
  return !renames || renames.pageInfo.hasNextPage ? [UNKNOWN_EDITOR] : [...editorsIn(item.userContentEdits), ...renames.nodes.map((e) => ({ author: actorLogin(e?.actor), association: "NONE" }))];
};
var NODES = 100;
function editorsOf(gh, ids) {
  const found = /* @__PURE__ */ new Map();
  for (let i = 0; i < ids.length; i += NODES) {
    const part = ids.slice(i, i + NODES);
    const answer = JSON.parse(gh("api", "graphql", "-f", `query=query { nodes(ids: ${JSON.stringify(part)}) { ... on Comment { ${EDITS} } } }`));
    part.forEach((id, j) => found.set(id, editorsIn(answer.data?.nodes?.[j]?.userContentEdits)));
  }
  return found;
}
var NODE = (edited) => `node: .node_id, edited: (${edited})`;
var CHANGED = ".updated_at != .created_at";
function attributed(gh, texts) {
  const editors = editorsOf(gh, texts.filter((t) => t.edited).map((t) => t.node));
  return texts.map(({ node, edited, ...text }) => ({ ...text, editors: edited ? editors.get(node) ?? [UNKNOWN_EDITOR] : [] }));
}

// node_modules/@cedarloom/providers/src/tracker/github/repository.mjs
import { isDeepStrictEqual } from "node:util";
import { execFileSync } from "node:child_process";

// node_modules/@cedarloom/shared/src/precheck.mjs
var USERNAME = /^[A-Za-z0-9_][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*$/;
var EMAIL = /^[A-Za-z0-9_][A-Za-z0-9_+-]*(?:\.[A-Za-z0-9_+-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/;
var MAX_LOGIN_LENGTH = 256;
var validLogin = (login) => typeof login === "string" && login.length <= MAX_LOGIN_LENGTH && (USERNAME.test(login) || EMAIL.test(login));
var writers = (permission) => {
  const known = /* @__PURE__ */ new Map();
  return (login) => {
    if (!validLogin(login)) return false;
    const cached = known.get(login);
    if (cached !== void 0) return cached;
    const writes = ["admin", "write"].includes(permission(login));
    known.set(login, writes);
    return writes;
  };
};
var authorLogin = (login) => (login ?? "").replace(/^app\/(.+)$/i, "$1[bot]").toLowerCase();

// node_modules/@cedarloom/providers/src/tracker/github/page-reads.mjs
var BLOCKING = "blocking(first: 50) { nodes { number state repository { nameWithOwner } } }";
var ISSUE = `number title state url createdAt updatedAt author { __typename login } assignees(first: 20) { nodes { login } } labels(first: 100) { nodes { name } } ${BLOCKING}`;
var ITEM = `... on Issue { title state ${BLOCKING} } ... on PullRequest { title pull: state }`;
var CLOSES = `closingIssuesReferences(first: 20) { nodes { number repository { nameWithOwner } ${BLOCKING} } }`;
var COMMENTS = "comments(last: 100) { totalCount nodes { author { __typename login } body } }";
var NODES2 = 4e5;
var nodesOf = ({ labels, items, pulls: pulls2, comments }) => labels.reduce((n, l) => n + l.first * (1 + 100 + 20 + 50), 0) + items.length * 50 + pulls2.length * (20 + 20 * 50) + comments.length * 100 + 40;
var FACTS = 'latestRelease { tagName publishedAt url } defaultBranchRef { name target { ... on Commit { statusCheckRollup { state } } } } refs(refPrefix: "refs/tags/", first: 10, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) { nodes { name compare(headRef: "HEAD") { aheadBy } } }';
var FILE = 'file: object(expression: "HEAD:cedarloom.json") { ... on Blob { text isTruncated } }';
function factsOf(r) {
  const { latestRelease: release, defaultBranchRef: branch } = r;
  const checks = branch?.target?.statusCheckRollup?.state ?? null;
  return {
    release: release && { tag: release.tagName, published: release.publishedAt, url: release.url },
    unreleased: r.refs.nodes.find((t) => t.name === release?.tagName)?.compare?.aheadBy ?? null,
    defaultBranch: branch?.name ?? null,
    checks
  };
}
function repositories(gh, asks) {
  if (!asks.length) return [];
  const query = `query { ${asks.map(({ repo, fields }, j) => {
    const [owner = "", name = ""] = repo.split("/");
    return `r${j}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${fields} }`;
  }).join(" ")} }`;
  let doc;
  try {
    doc = JSON.parse(gh("api", "graphql", "-f", `query=${query}`));
  } catch (e) {
    try {
      doc = JSON.parse(String(e.stdout ?? ""));
    } catch {
      throw e;
    }
    if (!doc.data) throw e;
  }
  return asks.map((_, j) => {
    const found = doc.data?.[`r${j}`];
    return found ? { ...found, failed: (doc.errors ?? []).flatMap(({ path: path2 }) => path2?.[0] === `r${j}` ? [path2[1]] : []) } : null;
  });
}
var gave = (r, ...names) => !names.some((name) => r["failed"].includes(name));
var gaveFacts = (r) => gave(r, "latestRelease", "defaultBranchRef", "refs");
var projectFacts = (gh, repos) => repositories(gh, repos.map((repo) => ({ repo, fields: FACTS }))).map((r, i) => {
  if (r && !gaveFacts(r)) throw new Error(`${repos[i]}: GitHub gave an error for its release, default branch or tags`);
  return r && factsOf(r);
});
var pageReads = (gh, asks) => {
  const fields = asks.map(({ repo, labels, items, pulls: pulls2, comments, facts }) => ({ repo, fields: [
    ...labels.map(({ name, first }, k) => `l${k}: issues(states: OPEN, labels: [${JSON.stringify(name)}], first: ${first}, orderBy: { field: CREATED_AT, direction: DESC }) { totalCount nodes { ${ISSUE} } }`),
    ...items.map((n) => `i${n}: issueOrPullRequest(number: ${n}) { ${ITEM} }`),
    ...pulls2.map((n) => `p${n}: pullRequest(number: ${n}) { ${CLOSES}${comments.includes(n) ? ` ${COMMENTS}` : ""} }`),
    "nameWithOwner",
    ...facts ? [FACTS, FILE] : []
  ].join(" ") }));
  const found = [];
  while (found.length < asks.length) {
    let end = found.length, nodes = 0;
    do
      nodes += nodesOf(asks[end++]);
    while (end < asks.length && nodes + nodesOf(asks[end]) <= NODES2);
    found.push(...repositories(gh, fields.slice(found.length, end)));
  }
  return asks.map(({ repo, labels, items, pulls: pulls2, facts }, j) => {
    const r = found[j];
    if (!r) return null;
    const blocking = /* @__PURE__ */ new Map();
    const blocks = (at, number, { blocking: { nodes } }) => blocking.set(`${at.toLowerCase()}#${number}`, { repo: at, number, blocks: nodes.map((b) => ({ repo: b.repository.nameWithOwner, number: b.number, state: b.state })) });
    const pullOf = (n) => {
      const p = r[`p${n}`];
      return p ? [{ number: n, p }] : [];
    };
    const { file } = r;
    return {
      issues: labels.map(({ first }, k) => {
        const { totalCount, nodes } = r[`l${k}`];
        return first < 100 && totalCount > first ? null : nodes.map((i) => {
          blocks(repo, i.number, i);
          return { number: i.number, title: i.title, state: i.state, url: i.url, labels: i.labels.nodes, assignees: i.assignees.nodes.map((a) => a.login), author: actorLogin(i.author), createdAt: i.createdAt, updatedAt: i.updatedAt };
        });
      }),
      items: items.flatMap((n) => {
        const i = r[`i${n}`];
        if (!i) return [];
        blocks(repo, n, { blocking: i.blocking ?? { nodes: [] } });
        return [{ number: n, title: i.title, state: i.state ?? i.pull ?? "" }];
      }),
      closing: pulls2.flatMap(pullOf).map(({ number, p }) => ({ number, issues: p.closingIssuesReferences.nodes.map((i) => {
        blocks(i.repository.nameWithOwner, i.number, i);
        return { repo: i.repository.nameWithOwner, number: i.number };
      }) })),
      comments: pulls2.flatMap(pullOf).flatMap(({ number, p }) => p.comments && p.comments.totalCount <= 100 ? [{ number, comments: p.comments.nodes.map((c) => ({ author: actorLogin(c.author), body: c.body })) }] : []),
      blocking: [...blocking.values()],
      // What GitHub failed to give is left out, so it is asked for again.
      ...facts && gaveFacts(r) ? { facts: factsOf(r) } : {},
      ...facts && gave(r, "file") ? { file: !file || !("text" in file) ? null : typeof file.text !== "string" || file.isTruncated ? false : file.text } : {}
    };
  });
};

// node_modules/@cedarloom/providers/src/tracker/github/read-ahead.mjs
import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads";

// node_modules/@cedarloom/shared/src/free-loop.mjs
import { execFile } from "node:child_process";
var TAKE_IN = 100;
function freeTime() {
  const since = performance.eventLoopUtilization();
  return () => performance.eventLoopUtilization(since).idle;
}
function freeLimit(ms, out) {
  const free2 = freeTime();
  let timer;
  const wait = (left) => {
    const due = performance.now() + left;
    timer = setTimeout(() => {
      const more = Math.max(ms - free2(), performance.now() - due > TAKE_IN ? TAKE_IN : 0);
      if (more >= 1) wait(more);
      else out();
    }, left);
  };
  wait(ms);
  return () => clearTimeout(timer);
}
function execFree(file, args, { timeout, killSignal, ...options }, done) {
  const child = execFile(file, args, { ...options, encoding: "utf8" }, (e, stdout, stderr) => {
    off();
    done(e, stdout, stderr);
  });
  const off = timeout ? freeLimit(timeout, () => {
    child.stdout?.destroy();
    child.stderr?.destroy();
    child.kill(killSignal);
  }) : () => {
  };
  child.stdin?.end();
}

// node_modules/@cedarloom/providers/src/tracker/github/read-ahead.mjs
var AT_ONCE = 4;
var SLOW = 15e3;
var FRESH = 6e4;
var LATE = 5e3;
var MOST_BESIDE = 12;
var GIVE_UP = 13e4;
function serve() {
  const { port, done } = process.getBuiltinModule("node:worker_threads").workerData;
  const { execFileSync: execFileSync2 } = process.getBuiltinModule("node:child_process");
  port.on("message", ({ file, args, options }) => {
    let answer;
    try {
      answer = { out: String(execFileSync2(file, args, options)) };
    } catch (e) {
      const { message, status: status3, signal, code, stdout, stderr } = e;
      answer = { error: { message, status: status3, signal, code, stdout, stderr } };
    }
    port.postMessage(answer);
    Atomics.add(done, 0, 1);
    Atomics.notify(done, 0);
  });
}
var FIELDS = /* @__PURE__ */ new Set(["-X", "--method", "-f", "--raw-field", "-F", "--field", "--input"]);
var isRead = (args) => args[0] !== "api" ? ["pr", "issue", "repo", "run", "label"].includes(args[0]) && ["list", "view", "checks"].includes(args[1]) : args[1] === "graphql" ? args.some((a) => /^query=\s*query\b/.test(a)) : !args.some((a) => FIELDS.has(a));
var isEtag = (arg) => arg?.startsWith("If-None-Match: ") === true;
var keyOf = (args) => JSON.stringify(args.filter((a, i) => !isEtag(a) && !(a === "-H" && isEtag(args[i + 1]))));
var unchanged = (e) => /^HTTP\/\S+ 304\b/.test(String(e?.stdout ?? ""));
var errorOf = ({ message, ...rest }) => Object.assign(new Error(message), rest);
var given = (answer) => {
  if ("error" in answer) throw errorOf(answer.error);
  return answer.out;
};
var asked = ({ file, args, options: { input: _input, stdio: _stdio, ...options } }) => new Promise((done) => {
  execFree(file, args, options, (e, stdout, stderr) => {
    if (!e) return done({ out: stdout });
    const { code } = e;
    done({ error: { message: e.message, status: typeof code === "number" ? code : null, signal: e.signal ?? null, ...typeof code === "string" ? { code } : e.killed ? { code: "ETIMEDOUT" } : {}, stdout, stderr } });
  });
});
function readsAhead(pass, ended2) {
  const done = new Int32Array(new SharedArrayBuffer(4));
  const threads = [];
  const kept = /* @__PURE__ */ new Map();
  const repos = /* @__PURE__ */ new Set();
  let planned;
  const started = () => {
    const { port1: port, port2 } = new MessageChannel();
    const worker = new Worker(`(${serve.toString()})()`, { eval: true, execArgv: [], workerData: { port: port2, done }, transferList: [port2] });
    const thread = { worker, port };
    worker.on("error", () => {
      if (threads.includes(thread)) threads.splice(threads.indexOf(thread), 1);
    });
    worker.unref();
    port.unref();
    threads.push(thread);
    return thread;
  };
  const takeIn = (until) => {
    for (; ; ) {
      const seen = Atomics.load(done, 0);
      let came = false;
      for (const thread of [...threads]) {
        const { read: read2 } = thread;
        if (!read2) continue;
        let answer2 = receiveMessageOnPort(thread.port)?.message;
        if (!answer2 && Date.now() - read2.at >= GIVE_UP) {
          threads.splice(threads.indexOf(thread), 1);
          void thread.worker.terminate();
          answer2 = { error: { message: `gh: no answer for ${read2.repo}` } };
        }
        if (!answer2) continue;
        thread.read = void 0;
        read2.answer = answer2;
        ended2("error" in answer2 ? errorOf(answer2.error) : void 0, read2.args);
        came = true;
      }
      if (came) return true;
      const left = until - Date.now();
      if (left <= 0) return false;
      Atomics.wait(done, 0, seen, left);
    }
  };
  const own = /* @__PURE__ */ new Set();
  const clear = (repo) => {
    if (repo !== void 0) own.delete(repo.toLowerCase());
    for (const [k, r] of kept) if (repo === void 0 ? !own.has(r.repo) : r.repo === repo.toLowerCase()) kept.delete(k);
    for (const name of repos) if (!own.has(name)) repos.delete(name);
  };
  let out = 0, prompt = 0;
  const waiting = [];
  const turnedAway = () => prompt >= AT_ONCE || out >= MOST_BESIDE;
  const next = () => {
    if (!turnedAway()) waiting.shift()?.();
  };
  const beside = async ({ repo, reads }, late = () => {
  }) => {
    const name = repo.toLowerCase();
    clear(name);
    own.add(name);
    repos.add(name);
    while (turnedAway()) await new Promise((go) => waiting.push(go));
    out++;
    prompt++;
    const took = freeTime();
    let held = true;
    const leave = () => {
      if (held) {
        held = false;
        prompt--;
        next();
      }
    };
    const off = freeLimit(LATE, () => {
      leave();
      late();
    });
    try {
      for (; ; ) {
        const wanted = planned = [];
        try {
          reads();
        } catch {
        } finally {
          planned = void 0;
        }
        if (!wanted.length) return took();
        for (const args of wanted) {
          let command2;
          try {
            command2 = pass(args);
          } catch {
            return took();
          }
          const read2 = { repo: name, at: Date.now(), beside: true };
          kept.set(keyOf(args), read2);
          read2.answer = await asked(command2);
          ended2("error" in read2.answer ? errorOf(read2.answer.error) : void 0, args);
        }
      }
    } finally {
      off();
      out--;
      leave();
      next();
    }
  };
  const read = (asks) => {
    takeIn(0);
    for (const { repo } of asks) repos.add(repo.toLowerCase());
    const todo = asks.map((ask) => ({ ...ask, wanted: [], since: 0 }));
    const slow = /* @__PURE__ */ new Set();
    const running = /* @__PURE__ */ new Map();
    for (; ; ) {
      while (todo.length && threads.filter((t) => t.read).length < AT_ONCE) {
        const next2 = todo.shift();
        if (!next2.wanted.length) {
          planned = next2.wanted;
          try {
            next2.reads();
          } catch {
          } finally {
            planned = void 0;
          }
        }
        const args = next2.wanted.shift();
        if (!args) continue;
        const known = kept.get(keyOf(args)), waiting2 = known && running.get(known);
        if (known?.answer) {
          todo.unshift(next2);
          continue;
        }
        if (waiting2) {
          next2.since ||= known.at;
          waiting2.push(next2);
          continue;
        }
        const thread = threads.find((t) => !t.read) ?? started();
        let command2;
        try {
          command2 = pass(args);
        } catch {
          todo.length = 0;
          break;
        }
        const { port } = thread;
        port.postMessage(command2);
        thread.read = { repo: next2.repo.toLowerCase(), at: Date.now(), args };
        kept.set(keyOf(args), thread.read);
        next2.since ||= thread.read.at;
        running.set(thread.read, [next2]);
      }
      if (!running.size || !takeIn(Math.max(...[...running.values()].flat().map((ask) => ask.since)) + SLOW)) return /* @__PURE__ */ new Set([...slow, ...[...running.values()].flat().map((ask) => ask.repo)]);
      for (const [r, asks2] of running) {
        if (!r.answer) continue;
        running.delete(r);
        for (const ask of asks2) if (Date.now() - ask.since > SLOW) slow.add(ask.repo);
        else todo.unshift(ask);
      }
    }
  };
  const answer = (args, input) => {
    const reads = input === void 0 && isRead(args), key = keyOf(args);
    if (planned) {
      if (!reads) throw new Error("a read ahead writes nothing");
      const known2 = kept.get(key);
      if (known2?.answer) return given(known2.answer);
      if (!planned.some((p) => keyOf(p) === key)) planned.push(args);
      throw new Error("not read yet");
    }
    if (!reads) {
      if (args[0] === "label" && args[1] === "create") return void 0;
      const text = args.join(" ").toLowerCase(), named = [...repos].filter((repo) => text.includes(repo));
      for (const [k, r] of kept) if (!named.length || named.includes(r.repo)) kept.delete(k);
      return void 0;
    }
    const known = kept.get(key);
    if (!known) return void 0;
    kept.delete(key);
    if (known.beside && !known.answer) return void 0;
    if (!known.answer) takeIn(0);
    if (known.answer && Date.now() - known.at > FRESH) return void 0;
    while (!known.answer) takeIn(known.at + GIVE_UP);
    if ("error" in known.answer && unchanged(known.answer.error) && !args.some(isEtag)) return void 0;
    return given(known.answer);
  };
  return { read, beside, clear, answer, planning: () => planned !== void 0 };
}

// node_modules/@cedarloom/providers/src/tracker/github/rule-changes.mjs
var said = (e) => String(e.stderr ?? e.message ?? "");
var PULL = { type: "pull_request", parameters: { dismiss_stale_reviews_on_push: false, require_code_owner_review: false, require_last_push_approval: false, required_approving_review_count: 0, required_review_thread_resolution: false } };
var APPROVAL = { type: "pull_request", parameters: { ...PULL.parameters, dismiss_stale_reviews_on_push: true, require_code_owner_review: true, required_approving_review_count: 1 } };
var ACTIONS = "github-actions[bot]";
var repositoryFacts = (gh, repo) => {
  const out = gh("api", `repos/${repo}`, "--jq", '{admin: (.permissions.admin == true), push: (.permissions.push == true), open: (.visibility == "public"), defaultBranch: (.default_branch // ""), org: (if .owner.type == "Organization" then .owner.login else null end), autoMerge: .allow_auto_merge, deletes: .delete_branch_on_merge, security: .security_and_analysis}');
  if (!out.trim()) throw new Error(`GitHub gave an empty answer for the repository ${repo}`);
  return JSON.parse(out);
};
var githubRuleChanges = (run) => {
  const gh = (...args) => run(args);
  const ruleset = (repo, name, target, include, rule, bypass = []) => ({
    change: { method: "POST", path: `repos/${repo}/rulesets`, body: { name: `CedarLoom: ${name}`, target, enforcement: "active", bypass_actors: bypass, conditions: { ref_name: { include: [include], exclude: [] } }, rules: [rule] } }
  });
  const onBranch = (repo, name, rule) => ruleset(repo, name, "branch", "~DEFAULT_BRANCH", rule);
  const onTags = (repo, name, type, tag, bypass) => {
    const pattern = tag === null ? null : tagPattern(tag);
    return pattern === null ? { why: "no release tag with a number names the pattern of the release tags" } : ruleset(repo, `${name} ${pattern}`, "tag", `refs/tags/${pattern}`, { type }, bypass);
  };
  const creation = (repo, tag) => {
    if (tag === null) return { why: "there is no release yet, which shows who creates the release tags" };
    const author = gh("api", `repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, "--jq", '.author.login // ""').trim();
    const pushers = gh("api", `repos/${repo}/actions/runs?event=push&branch=${encodeURIComponent(tag)}&per_page=100`, "--jq", '.workflow_runs[] | .actor.login // "an unknown account"').split("\n").filter(Boolean);
    const creators = [.../* @__PURE__ */ new Set([author, ...pushers])];
    const people = creators.filter((login) => !login.endsWith("[bot]"));
    if (people.length) return { why: `the release ${tag} was made by ${people.map((p) => p || "an unknown account").join(", ")}, no app, so the rule would stop the next release: let the release job create the tag as a GitHub App first` };
    if (creators.length > 1) return { why: `the release ${tag} was made by more than one app (${creators.join(", ")}), so the one that creates the tag is unknown` };
    if (author === ACTIONS) return { why: `the release job creates the tag ${tag} with the token of GitHub Actions, which no bypass list takes, so the rule would stop the next release: let it use a GitHub App first` };
    let app;
    try {
      app = Number(gh("api", `apps/${encodeURIComponent(author.slice(0, -"[bot]".length))}`, "--jq", ".id"));
    } catch (e) {
      if (!/HTTP 40[34]/.test(said(e)) || RATE_LIMIT.test(said(e))) throw e;
      return { why: `the app ${author}, which releases, cannot be read, so it cannot be put on the bypass list here` };
    }
    if (!Number.isSafeInteger(app) || app <= 0) return { why: `GitHub names no id of the app ${author}` };
    return onTags(repo, `only ${author} creates release tags`, "creation", tag, [{ actor_id: app, actor_type: "Integration", bypass_mode: "always" }]);
  };
  const pinned = (repo) => {
    const now = JSON.parse(gh("api", `repos/${repo}/actions/permissions`, "--jq", "{enabled, allowed_actions}"));
    if (!now.enabled) return { why: "GitHub Actions is off for the repository" };
    return { change: { method: "PUT", path: `repos/${repo}/actions/permissions`, body: { enabled: true, ...now.allowed_actions === null ? {} : { allowed_actions: now.allowed_actions }, sha_pinning_required: true } } };
  };
  const set = (repo, body) => ({ change: { method: "PATCH", path: `repos/${repo}`, body } });
  const security = (repo, feature) => set(repo, { security_and_analysis: { [feature]: { status: "enabled" } } });
  const on = (repo, path2) => ({ change: { method: "PUT", path: `repos/${repo}/${path2}`, body: {} } });
  const offers = {
    reviewers: () => ({ why: "how many people must approve is yours to say" }),
    pull: (repo) => onBranch(repo, "pull request needed", PULL),
    approval: (repo) => onBranch(repo, "your approval needed", APPROVAL),
    checks: (repo, { check }) => check ? onBranch(repo, `required check ${check.name}`, { type: "required_status_checks", parameters: { strict_required_status_checks_policy: false, required_status_checks: [{ context: check.name, ...check.app === null ? {} : { integration_id: check.app } }] } }) : { why: "no recent pull request shows a check to require" },
    force: (repo) => onBranch(repo, "no force push", { type: "non_fast_forward" }),
    deletion: (repo) => onBranch(repo, "no deletion", { type: "deletion" }),
    tagUpdate: (repo, { tag }) => onTags(repo, "no moved release tag", "update", tag),
    tagDeletion: (repo, { tag }) => onTags(repo, "no deleted release tag", "deletion", tag),
    tagCreation: (repo, { tag }) => creation(repo, tag),
    immutableReleases: (repo) => on(repo, "immutable-releases"),
    autoMerge: (repo) => set(repo, { allow_auto_merge: true }),
    deleteMergedBranches: (repo) => set(repo, { delete_branch_on_merge: true }),
    dependencyAlerts: (repo) => on(repo, "vulnerability-alerts"),
    dependencyUpdates: (repo) => on(repo, "automated-security-fixes"),
    secretScanning: (repo) => security(repo, "secret_scanning"),
    pushProtection: (repo) => security(repo, "secret_scanning_push_protection"),
    pinnedActions: pinned,
    limitedEnvironments: () => ({ why: "a change through the API would drop an environment's reviewers and wait time, so set it on the page of each environment" }),
    keptIssues: () => ({ why: "GitHub's API does not set it: an owner of the organization does" }),
    mergeNeedsPipeline: () => ({ why: "GitHub has no such setting" })
  };
  return {
    ruleOffer: (repo, rule, target) => offers[rule](repo, target),
    applyRuleChange: (repo, change) => {
      run(["api", "--method", change.method, ownPath(change, `repos/${repo}`), "--input", "-"], JSON.stringify(change.body));
    },
    // A classic token names its scopes in a header of every answer, a fine-grained or app one has no such header.
    identity: (repo, keys) => {
      let login = null, scopes;
      try {
        const out = gh("api", "-i", "user", "--jq", ".login"), [head = "", ...rest] = out.split(/\r?\n\r?\n/);
        login = rest.join("\n").trim();
        scopes = /^x-oauth-scopes:(.*)$/im.exec(head)?.[1]?.split(",").map((s) => s.trim());
      } catch (e) {
        if (!/Resource not accessible by integration/.test(said(e))) throw e;
      }
      const { push, open } = repositoryFacts(gh, repo);
      const list = (path2, jq) => gh("api", "--paginate", path2, "--jq", jq).split("\n").filter(Boolean);
      const user = login === null ? "" : `users/${encodeURIComponent(login)}`;
      return {
        login,
        push: scopes === void 0 ? login !== null && !push ? false : null : push && (scopes.includes("repo") || open && scopes.includes("public_repo")),
        keys: !keys || login === null ? null : { ssh: list(`${user}/ssh_signing_keys`, ".[].key"), gpg: list(`${user}/gpg_keys`, ".[] | .key_id, .subkeys[]?.key_id") }
      };
    }
  };
};

// node_modules/@cedarloom/providers/src/tracker/issue-events.mjs
var issueMatch = (key, at, number, title, url) => ({ key, at, subject: { kind: "issue", number, title, url } });
function carriers(list, repo, asks) {
  const found = /* @__PURE__ */ new Map();
  for (const ask of asks) {
    for (const i of list(repo, { state: "open", ...ask, limit: 100 })) {
      if (!found.has(i.number)) found.set(i.number, issueMatch(`issue:${i.number}`, i.updatedAt, i.number, i.title, i.url));
    }
  }
  return [...found.values()];
}

// node_modules/@cedarloom/providers/src/tracker/github/issue-events.mjs
var EVENTS = ".[] | select(.issue != null) | {id, event, at: .created_at, label: (.label.name // null), assignee: (.assignee.login // null), reviewer: (.requested_reviewer.login // null), number: .issue.number, title: .issue.title, url: .issue.html_url, pr: (.issue.pull_request != null), labels: [.issue.labels[]?.name]}";
var OPENED = ".[] | select(.pull_request == null) | {number, title, url: .html_url, at: .created_at, author: (.user.login // null), labels: [.labels[].name]}";
var COMMENTS2 = '.[] | select(.html_url | test("/issues/[0-9]+#")) | {id, at: .created_at, author: (.user.login // null), url: .html_url, number: (.issue_url | sub(".*/"; "") | tonumber)}';
var issueEvents = (read, repo) => read(`repos/${repo}/issues/events`, EVENTS, true);
var LISTED = { "issue.unlabeled": "unlabeled", "issue.assigned": "assigned", "issue.closed": "closed", "issue.reopened": "reopened" };
function listed(read, repo, type, filter, since) {
  return issueEvents(read, repo).filter((e) => e.event === type && !e.pr && after(e.at, since)).filter((e) => type === "unlabeled" ? anyOf(filter.labels, [e.label]) : anyOf(filter.labels, e.labels)).filter((e) => type !== "assigned" || anyOf(filter.assignees, [e.assignee])).map((e) => issueMatch(`event:${e.id}`, e.at, e.number, e.title, e.url));
}
var githubIssueEvents = (read, list) => (repo, event, filter, since) => {
  const type = LISTED[event];
  if (type !== void 0) return listed(read, repo, type, filter, since);
  switch (event) {
    case "issue.labeled":
      return carriers(list, repo, (filter.labels ?? []).map((label) => ({ label })));
    case "issue.matched":
      return carriers(list, repo, (filter.query ?? []).map((search) => ({ search })));
    case "issue.opened":
      return read(`repos/${repo}/issues?state=all&sort=created&direction=desc`, OPENED, true).filter((i) => after(i.at, since) && anyOf(filter.labels, i.labels) && anyOf(filter.authors, [i.author])).map((i) => issueMatch(`issue:${i.number}`, i.at, i.number, i.title, i.url));
    case "issue.commented":
      return read(`repos/${repo}/issues/comments?sort=created&direction=desc`, COMMENTS2, true).filter((c) => after(c.at, since) && anyOf(filter.authors, [c.author])).map((c) => issueMatch(`comment:${c.id}`, c.at, c.number, null, c.url));
    default:
      throw new Error(`${event}: not an issue event GitHub's issue provider reports`);
  }
};

// node_modules/@cedarloom/config/src/merge.mjs
var GOOD = ["SUCCESS", "SKIPPED", "NEUTRAL"];
var FAILED = ["FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ERROR"];
var stateOf = (c) => c.state === "pending" ? "pending" : GOOD.includes(c.conclusion ?? "") ? "green" : "red";
var checkStates = (checks) => newestChecks(checks).map((c) => ({ name: c.name, state: stateOf(c), conclusion: c.conclusion ?? "" }));
function newestChecks(checks) {
  const startOf = (c) => [c.startedAt, c.completedAt].map(Date.parse).find((at) => at > 0) ?? Infinity;
  const RANK = { green: 0, pending: 1, red: 2 };
  const rank = (c) => stateOf(c) === "red" && FAILED.includes(c.conclusion ?? "") ? 3 : RANK[stateOf(c)];
  const newest = /* @__PURE__ */ new Map();
  for (const c of checks) {
    const key = checkKey(c);
    const kept = newest.get(key);
    if (!kept || startOf(kept) < startOf(c) || startOf(kept) === startOf(c) && rank(kept) < rank(c)) newest.set(key, c);
  }
  return [...newest.values()];
}
var checkKey = (c) => c.workflow === null ? `status
${c.name}` : `run
${c.name}
${c.workflow}`;

// node_modules/@cedarloom/providers/src/tracker/repository-events.mjs
var pr = (number, title, url) => ({ kind: "pull-request", number, title, url });
var branchOf = (filter, base) => filter.branches === void 0 || filter.branches.includes(base);
function opened(pulls2, filter, since) {
  return pulls2.filter((p) => after(p.created, since) && branchOf(filter, p.base) && anyOf(filter.labels, p.labels) && anyOf(filter.authors, [p.author])).map((p) => ({ key: `pr:${p.number}`, at: p.created, subject: pr(p.number, p.title, p.url) }));
}
function ended(pulls2, merged, filter, since) {
  return pulls2.flatMap((p) => {
    const at = merged ? p.merged : p.merged === null ? p.closed : null;
    return at !== null && after(at, since) && branchOf(filter, p.base) && anyOf(filter.labels, p.labels) ? [{ key: `pr:${p.number}`, at, subject: pr(p.number, p.title, p.url) }] : [];
  });
}
var HEAD_STATES = {
  "pr.checks-failed": (p) => p.checks !== null && checkStates(p.checks).some((c) => c.state === "red" && FAILED.includes(c.conclusion)),
  "pr.checks-passed": (p) => p.checks !== null && p.checks.length > 0 && checkStates(p.checks).every((c) => c.state === "green"),
  "pr.conflicted": (p) => p.conflicted
};
function headState(list, holds, filter) {
  return list.filter((p) => holds(p) && branchOf(filter, p.base) && anyOf(filter.labels, p.labels)).map((p) => ({ key: `pr:${p.number}:${p.head}`, at: p.updated, subject: pr(p.number, p.title, p.url) }));
}
function pullEvents(items, filter, since) {
  return items.filter((e) => after(e.at, since) && branchOf(filter, e.base) && anyOf(filter.labels, e.labels) && anyOf(filter.reviewers, [e.reviewer]) && anyOf(filter.states, [e.state])).map((e) => ({ key: e.key, at: e.at, subject: pr(e.number, e.title, e.url) }));
}
function released(releases, since) {
  return releases.flatMap((r) => r.at !== null && after(r.at, since) ? [{ key: `release:${r.id}`, at: r.at, subject: { kind: "release", number: null, title: r.title, url: r.url } }] : []);
}
function completed(runs, filter, since) {
  return runs.filter((r) => !r.fork && !r.branch?.startsWith("cedarloom/") && after(r.at, since) && anyOf(filter.workflows, [r.workflow]) && (filter.branches === void 0 || r.branch !== null && filter.branches.includes(r.branch)) && anyOf(filter.conclusions, [r.conclusion])).map((r) => ({ key: `run:${r.id}:${r.attempt}`, at: r.at, subject: { kind: "run", number: r.number, title: r.workflow, url: r.url } }));
}
function pushed(provider2, repo, filter) {
  return (filter.branches ?? []).flatMap((branch) => {
    const sha = provider2.branchHead(repo, branch);
    return sha === null ? [] : [{ key: `push:${branch}:${sha}`, at: provider2.commitDate(repo, sha), subject: { kind: "branch", number: null, title: branch, url: provider2.webUrl(repo, { kind: "commit", sha }) } }];
  });
}
var need = (list, event, host) => {
  if (list === void 0) throw new Error(`${event}: not a repository event the ${host} provider reports`);
  return list;
};
var repositoryEvents = (provider2, lists, host) => (repo, event, filter, since) => {
  const holds = HEAD_STATES[event];
  if (holds !== void 0) return headState(need(lists.open, event, host)(repo, since, event !== "pr.conflicted"), holds, filter);
  switch (event) {
    case "pr.opened":
      return opened(need(lists.pulls, event, host)(repo, since), filter, since);
    case "pr.merged":
      return ended(need(lists.pulls, event, host)(repo, since), true, filter, since);
    case "pr.closed":
      return ended(need(lists.pulls, event, host)(repo, since), false, filter, since);
    case "pr.ready":
    case "pr.review-requested":
    case "pr.reviewed":
      return pullEvents(need(lists.pullEvents, event, host)(repo, since, event), filter, since);
    case "release.published":
      return released(need(lists.releases, event, host)(repo, since), since);
    case "workflow.completed":
      return completed(need(lists.runs, event, host)(repo, since), filter, since);
    case "branch.pushed":
      return pushed(provider2(), repo, filter);
    default:
      throw new Error(`${event}: not a repository event the ${host} provider reports`);
  }
};

// node_modules/@cedarloom/providers/src/tracker/github/repository-events.mjs
var PULLS = ".[] | {number, title, url: .html_url, base: .base.ref, author: (.user.login // null), labels: [.labels[].name], created: .created_at, updated: .updated_at, closed: .closed_at, merged: .merged_at}";
var REVIEWS = ".[] | {id, state, at: .submitted_at, url: .html_url}";
var RELEASES = '.[] | select(.draft | not) | {id, title: (if (.name // "") == "" then .tag_name else .name end), url: .html_url, at: .published_at}';
var TAGS = ".[] | {name, sha: .commit.sha}";
var RUNS = '.workflow_runs[] | select(.event != "merge_group" and .event != "workflow_run") | {id, event, sha: .head_sha, attempt: .run_attempt, workflow: .name, branch: .head_branch, conclusion: (.conclusion // null | if . == null then null else gsub("_"; "-") end), at: .updated_at, url: .html_url, number: .run_number, fork: ((.head_repository.full_name // "") != (.repository.full_name // ""))}';
var HEAD = "{sha: .commit.sha, at: .commit.commit.committer.date, url: ._links.html}";
var REVIEWED_PRS = 10;
var pulls = (read, repo, query) => read(`repos/${repo}/pulls?${query}`, PULLS, true);
function reviewed(read, repo, filter, since) {
  const states = filter.states?.map((n) => n.replaceAll("-", "_"));
  return pulls(read, repo, "state=all&sort=updated&direction=desc").filter((p) => after(p.updated, since) && branchOf(filter, p.base)).slice(0, REVIEWED_PRS).flatMap((p) => read(`repos/${repo}/pulls/${p.number}/reviews`, REVIEWS).flatMap((r) => r.at !== null && after(r.at, since) && anyOf(states, [r.state]) ? [{ key: `review:${r.id}`, at: r.at, subject: pr(p.number, p.title, r.url) }] : []));
}
function requested(read, repo, type, filter, since) {
  return issueEvents(read, repo).filter((e) => e.event === type && e.pr && after(e.at, since) && anyOf(filter.labels, e.labels)).filter((e) => type !== "review_requested" || anyOf(filter.reviewers, [e.reviewer])).map((e) => ({ key: `event:${e.id}`, at: e.at, subject: pr(e.number, e.title, e.url) }));
}
function pushed2(read, repo, filter) {
  return (filter.branches ?? []).flatMap((branch) => read(`repos/${repo}/branches/${encodeURIComponent(branch)}`, HEAD).map((h) => ({ key: `push:${branch}:${h.sha}`, at: h.at, subject: { kind: "branch", number: null, title: branch, url: h.url } })));
}
var githubRepositoryEvents = (read, provider2) => {
  const shared = repositoryEvents(provider2, {
    // Created or ended pull requests, the newest first by the event's own time.
    pulls: (repo) => pulls(read, repo, "state=all&sort=updated&direction=desc"),
    // The open pull requests with their checks, in one GraphQL read.
    open: (repo) => provider2().openPullRequestList(repo, 100).map((p) => ({
      number: p.number,
      title: p.title,
      url: p.url,
      base: p.baseRefName,
      labels: p.labels.map((l) => l.name),
      head: p.headRefOid,
      updated: p.updatedAt,
      conflicted: p.mergeable === "CONFLICTING",
      checks: p.checks
    })),
    releases: (repo) => read(`repos/${repo}/releases`, RELEASES, true),
    runs: (repo, since) => {
      const runs = read(`repos/${repo}/actions/runs?status=completed`, RUNS, true);
      if (!runs.some((run) => after(run.at, since))) return runs;
      const tags = new Set(read(`repos/${repo}/tags`, TAGS).map((t) => `${t.name} ${t.sha}`));
      return runs.map(({ event, sha, ...run }) => event === "release" || tags.has(`${run.branch} ${sha}`) ? { ...run, branch: null } : run);
    }
  }, "GitHub");
  return (repo, event, filter, since) => {
    switch (event) {
      case "pr.ready":
        return requested(read, repo, "ready_for_review", filter, since);
      case "pr.review-requested":
        return requested(read, repo, "review_requested", filter, since);
      case "pr.reviewed":
        return reviewed(read, repo, filter, since);
      case "branch.pushed":
        return pushed2(read, repo, filter);
      default:
        return shared(repo, event, filter, since);
    }
  };
};

// node_modules/@cedarloom/providers/src/tracker/github/repository.mjs
var ghProgram = () => executable("gh");
var plain = (env) => ({ ...env ? env() : process.env, GH_FORCE_TTY: void 0, CLICOLOR_FORCE: void 0 });
var commandOf = (options, args, input) => {
  const { program: file, env, stderr = "pipe", ...limits } = options;
  const gh = file ?? ghProgram();
  if (!gh) throw new Error("gh is in no absolute folder of PATH");
  const stdio = stderr === "echo" ? { input: input ?? "" } : { input, stdio: [input === void 0 ? "ignore" : "pipe", "pipe", stderr] };
  return { file: gh, args, options: { ...stdio, encoding: "utf8", env: plain(env), maxBuffer: 64 << 20, timeout: 12e4, killSignal: "SIGKILL", windowsHide: true, ...limits } };
};
var runner = (options = {}) => (args, input, ms) => {
  const command2 = commandOf(ms === void 0 ? options : { ...options, timeout: Math.ceil(ms) }, args, input);
  return execFileSync(command2.file, command2.args, command2.options);
};
var aheadRunner = (limits) => {
  const ahead2 = readsAhead((args) => commandOf(limits(), args), () => {
  });
  return Object.assign((args, input) => ahead2.answer(args, input) ?? runner(limits())(args, input), { ahead: ahead2 });
};
var RATE_WAIT = 6e4;
var RATE_WAIT_MAX = 60 * 6e4;
function rateGate(run, log, now = Date.now, at = () => "GitHub", pauses = /* @__PURE__ */ new Map()) {
  const until = () => pauses.get(at())?.until ?? 0;
  const paused = () => now() < until();
  const enter = () => {
    if (paused()) throw new Error(`GitHub calls paused until ${new Date(until()).toISOString()} ${pauses.get(at())?.why ?? AFTER_LIMIT}`);
  };
  const left = (e) => {
    const last = pauses.get(at());
    if (last && now() < last.until) return;
    if (e === void 0) {
      if (last) pauses.delete(at());
      return;
    }
    const first = String(e.stderr || e.message).trim().split("\n")[0] ?? "";
    if (!RATE_LIMIT.test(first)) return;
    const wait = last?.wait === void 0 ? RATE_WAIT : Math.min(last.wait * 2, RATE_WAIT_MAX), end = now() + wait;
    pauses.set(at(), { until: end, wait });
    log(`GitHub rate limit (${first}): no GitHub call until ${new Date(end).toISOString()}`);
  };
  const call = (...args) => {
    enter();
    let out;
    try {
      out = run(...args);
    } catch (e) {
      left(e);
      throw e;
    }
    left();
    return out;
  };
  return Object.assign(call, { paused, enter, left });
}
var standalone = () => runner({ stderr: "echo" });
var OWN = { env: watcherEnv };
var free = runner(OWN);
var calls = { rest: 0, graphql: 0, unchanged: 0 };
var warn = (line) => {
  console.error(line);
};
var onRateLimit = (say) => {
  warn = say;
};
var count = (args) => {
  calls[args[0] === "pr" || args[0] === "issue" || args[1] === "graphql" ? "graphql" : "rest"]++;
};
var countUnchanged = (e) => {
  if (unchanged(e)) calls.unchanged++;
};
var gate = rateGate((args, input, ms) => {
  count(args);
  try {
    return free(args, input, ms);
  } catch (e) {
    countUnchanged(e);
    throw e;
  }
}, (line) => warn(line), Date.now, githubHost, hostPauses);
var isLimits = (args) => args[1] === "rate_limit";
var ahead = readsAhead((args) => {
  if (!isLimits(args)) gate.enter();
  const command2 = commandOf(OWN, args);
  if (!isLimits(args)) count(args);
  return command2;
}, (e, args) => {
  if (!isLimits(args)) {
    countUnchanged(e);
    gate.left(e);
  }
});
var budget = Object.assign((args, input, ms) => {
  if (isLimits(args)) return ahead.answer(args, input) ?? free(args, input, ms);
  return (ahead.planning() || !gate.paused() ? ahead.answer(args, input) : void 0) ?? gate(args, input, ms);
}, { ahead: { read: ahead.read, beside: ahead.beside, clear: ahead.clear } });
var parsed = (out) => out.split("\n").filter(Boolean).map((line) => JSON.parse(line));
var listed2 = (out) => out.split("\n").filter(Boolean);
var PAGE = 100;
function githubSettings(gh, repo) {
  const shown = repositoryFacts(gh, repo);
  const read = (path2, jq, missing) => {
    try {
      const out = gh("api", path2, "--paginate", "--jq", `[${jq}]`).trim();
      return out ? out.split("\n").flatMap((page) => JSON.parse(page)) : [true];
    } catch (e) {
      const why = String(e.stderr ?? "");
      if (/HTTP 404/.test(why)) return missing === null ? null : [missing];
      if (/HTTP 403/.test(why) && !RATE_LIMIT.test(why)) return null;
      throw e;
    }
  };
  const off = shown.admin ? false : null, flag = (path2, jq, missing = null) => {
    const value = read(path2, jq, missing)?.[0];
    return typeof value === "boolean" ? value : null;
  };
  const secured = (name, feature) => shown.security === null ? { [name]: null } : { [name]: shown.security[feature] ? shown.security[feature].status === "enabled" : "plan" };
  const environments = read(`repos/${repo}/environments?per_page=100`, ".environments[] | .deployment_branch_policy != null", null);
  return {
    immutableReleases: flag(`repos/${repo}/immutable-releases`, ".enabled", off),
    autoMerge: shown.autoMerge,
    deleteMergedBranches: shown.deletes,
    dependencyAlerts: flag(`repos/${repo}/vulnerability-alerts`, ".", off),
    ...secured("dependencyUpdates", "dependabot_security_updates"),
    ...secured("secretScanning", "secret_scanning"),
    ...secured("pushProtection", "secret_scanning_push_protection"),
    pinnedActions: flag(`repos/${repo}/actions/permissions`, ".sha_pinning_required"),
    ...environments?.length === 0 ? {} : { limitedEnvironments: environments && environments.every(Boolean) },
    ...shown.org === null ? {} : { keptIssues: flag(`orgs/${shown.org}`, "if .members_can_delete_issues == null then null else (.members_can_delete_issues | not) end") }
  };
}
var answers = /* @__PURE__ */ new Map();
function conditional(run, path2, jq, newest = false, kept = answers) {
  const url = `${path2}${path2.includes("?") ? "&" : "?"}per_page=${PAGE}`;
  const key = `${url} ${jq}`;
  const known = kept.get(key);
  let out;
  try {
    out = run(["api", "-i", ...known ? ["-H", `If-None-Match: ${known.etag}`] : [], url, "--jq", `length, (${jq})`]);
  } catch (e) {
    if (!known || !unchanged(e)) throw e;
    return parsed(keep(kept, key, known).out);
  }
  const split = /\r?\n\r?\n/.exec(out);
  const head = split ? out.slice(0, split.index) : out;
  const [length = "", ...items] = (split ? out.slice(split.index + split[0].length) : "").split("\n");
  if (!newest && Number(length) >= PAGE) {
    kept.delete(key);
    return parsed(run(["api", "--paginate", url, "--jq", jq]));
  }
  const body = items.join("\n");
  const etag = /^etag:[ \t]*(\S.*?)[ \t]*$/im.exec(head)?.[1];
  if (etag) keep(kept, key, { etag, out: body });
  else kept.delete(key);
  return parsed(body);
}
var mergeMethodOf = (m) => ["merge", "squash", "rebase"].find((x) => x === String(m).toLowerCase()) ?? null;
var status2 = (e) => String(e.stderr ?? e.message ?? "");
var MB = 1024 * 1024;
function githubBranchRules(read, repo, branch, without = /* @__PURE__ */ new Set()) {
  const at = `repos/${repo}/branches/${encodeURIComponent(branch)}`;
  const r = noRules();
  const all = read(`repos/${repo}/rules/branches/${encodeURIComponent(branch)}`, ".[]");
  const exempt = new Set(without), always = /* @__PURE__ */ new Set();
  for (const id of new Set(all.flatMap((x) => x.ruleset_id ?? []))) {
    let set;
    try {
      [set] = read(`repos/${repo}/rulesets/${id}`, "{name, bypass: .current_user_can_bypass}");
    } catch (e) {
      if (!/HTTP 40[34]/.test(status2(e)) || RATE_LIMIT.test(status2(e))) throw e;
    }
    if (set?.bypass === "exempt") exempt.add(id);
    if (set?.bypass === "always" && !without.has(id)) {
      r.bypassed.push(set.name);
      always.add(id);
    }
  }
  const methods = (list) => {
    r.mergeMethods = (r.mergeMethods ?? ["merge", "squash", "rebase"]).filter((m) => list.includes(m));
  };
  const reviews = (approvals = 0, codeOwners = false, lastPush = false, threads = false, stale = false) => {
    r.approvals = Math.max(r.approvals, approvals);
    r.codeOwners ||= codeOwners;
    r.lastPushApproval ||= lastPush;
    r.resolvedThreads ||= threads;
    r.staleApprovals ||= stale;
  };
  const bind = (check, app) => {
    if (app != null && app > 0 && !r.bound.some((b) => b.check === check && b.app === app)) r.bound.push({ check, app });
  };
  const least = (a, b) => a === null ? b : Math.min(a, b);
  for (const { type, ruleset_id, parameters: p = {} } of all) {
    if (ruleset_id !== void 0 && exempt.has(ruleset_id)) continue;
    if (Array.isArray(p["ignored_file_paths"]) && p["ignored_file_paths"].length) {
      r.other.push(`${type} with ignored_file_paths`);
      continue;
    }
    const pattern = () => ({ operator: p["operator"], pattern: String(p["pattern"]), negate: p["negate"] === true });
    switch (type) {
      case "required_signatures":
        r.signedCommits = true;
        break;
      case "required_linear_history":
        r.linearHistory = true;
        break;
      case "non_fast_forward":
        r.noForcePush = true;
        break;
      case "deletion":
        r.noDeletion = true;
        break;
      case "merge_queue":
        r.queue = { kind: "queue", method: mergeMethodOf(p["merge_method"]), groupSize: Number(p["max_entries_to_merge"]) || null, timeoutMinutes: Number(p["check_response_timeout_minutes"]) || null };
        break;
      case "required_status_checks":
        r.upToDate ||= p["strict_required_status_checks_policy"] === true;
        for (const c of p["required_status_checks"] ?? []) {
          r.requiredChecks.push(c.context);
          bind(c.context, c.integration_id);
        }
        break;
      case "commit_message_pattern":
        r.commitPattern.push(pattern());
        break;
      case "branch_name_pattern":
        r.branchPattern.push(pattern());
        break;
      case "file_path_restriction":
        r.pathLimits.paths.push(...p["restricted_file_paths"] ?? []);
        break;
      case "file_extension_restriction":
        r.pathLimits.extensions.push(...p["restricted_file_extensions"] ?? []);
        break;
      case "max_file_path_length":
        r.pathLimits.maxPathLength = least(r.pathLimits.maxPathLength, Number(p["max_file_path_length"]));
        break;
      case "max_file_size":
        r.pathLimits.maxFileSize = least(r.pathLimits.maxFileSize, Number(p["max_file_size"]) * MB);
        break;
      case "pull_request": {
        for (const x of p["required_reviewers"] ?? []) if (x.reviewer.type === "Team") r.requiredReviewers.push({ patterns: x.file_patterns, team: x.reviewer.id });
        reviews(Number(p["required_approving_review_count"] ?? 0), p["require_code_owner_review"] === true, p["require_last_push_approval"] === true, p["required_review_thread_resolution"] === true, p["dismiss_stale_reviews_on_push"] === true);
        if (Array.isArray(p["allowed_merge_methods"])) methods(p["allowed_merge_methods"]);
        break;
      }
      default:
        r.other.push(type);
    }
  }
  let branchRead;
  try {
    [branchRead] = read(at, "{protected, checks: (.protection.required_status_checks // {})}");
  } catch (e) {
    if (!/Branch not found/.test(status2(e))) throw e;
    r.unread.push(NO_BRANCH_YET);
  }
  const { protected: guarded = false, checks = {} } = branchRead ?? {};
  if (checks.enforcement_level !== "off") {
    r.requiredChecks.push(...checks.contexts ?? []);
    for (const c of checks.checks ?? []) bind(c.context, c.app_id);
  }
  if (guarded) {
    let c;
    try {
      [c] = read(`${at}/protection`, ".");
    } catch (e) {
      if (/HTTP 403|HTTP 404/.test(status2(e)) && !/Branch not protected/.test(status2(e)) && !RATE_LIMIT.test(status2(e))) r.unread.push("classic branch protection");
      else if (!/Branch not protected/.test(status2(e))) throw e;
    }
    if (c) {
      r.signedCommits ||= c.required_signatures?.enabled === true;
      r.linearHistory ||= c.required_linear_history?.enabled === true;
      r.noForcePush ||= c.allow_force_pushes?.enabled === false;
      r.noDeletion ||= c.allow_deletions?.enabled === false;
      r.upToDate ||= c.required_status_checks?.strict === true;
      const v = c.required_pull_request_reviews;
      reviews(v?.required_approving_review_count ?? 0, v?.require_code_owner_reviews === true, v?.require_last_push_approval === true, c.required_conversation_resolution?.enabled === true, v?.dismiss_stale_reviews === true);
    }
  }
  r.requiredChecks = [...new Set(r.requiredChecks)];
  r.other = [...new Set(r.other)];
  if (always.size) {
    const held = githubBranchRules(read, repo, branch, always);
    r.bypassable = Object.keys(held).filter((k) => k !== "bypassed" && k !== "bypassable" && !isDeepStrictEqual(r[k], held[k]));
  }
  return r;
}
var THREADS = "query($owner: String!, $name: String!, $n: Int!, $endCursor: String) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { reviewThreads(first: 100, after: $endCursor) { nodes { id isResolved isOutdated path line diffSide comments(first: 1) { nodes { fullDatabaseId author { __typename login } url body } } newest: comments(last: 1) { totalCount nodes { author { __typename login } body } } } pageInfo { hasNextPage endCursor } } } } }";
var UNRESOLVED = `.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved | not) | .comments.nodes[0] as $c | .newest as $r | {id, comment: ($c.fullDatabaseId // null), path: (.path // ""), line} + (if .diffSide == "LEFT" then {left: true} else {} end) + {outdated: .isOutdated, author: (if $c.author.__typename == "Bot" then "\\($c.author.login)[bot]" else $c.author.login end), bot: ($c.author.__typename == "Bot"), url: ($c.url // ""), body: ($c.body // ""), answeredBy: (if $r.totalCount > 1 and (($r.nodes[0].body // "") | split("\\n") | any(.[]; gsub("^\\\\s+|\\\\s+$"; "") == ${JSON.stringify(AGENT_LINE)})) then (if $r.nodes[0].author.__typename == "Bot" then "\\($r.nodes[0].author.login)[bot]" else ($r.nodes[0].author.login // null) end) else null end)}`;
var RESOLVE = "mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { id } } }";
var CONTEXT = "... on CheckRun { name status conclusion startedAt completedAt detailsUrl checkSuite { app { slug databaseId } workflowRun { databaseId workflow { name } } } } ... on StatusContext { context state createdAt targetUrl creator { kind: __typename login } }";
var checkOf = (c) => {
  if (c.context !== void 0) {
    const pending = ["PENDING", "EXPECTED"].includes(c.state ?? "");
    return { name: c.context, workflow: null, state: pending ? "pending" : "completed", conclusion: pending ? null : c.state ?? null, runId: null, startedAt: c.createdAt ?? "", completedAt: "", url: c.targetUrl ?? "", by: !c.creator ? null : c.creator.kind === "Bot" ? `app/${c.creator.login}` : c.creator.login };
  }
  const done = c.status === "COMPLETED";
  const run = c.checkSuite?.workflowRun;
  const link = githubLinks.parseWebUrl(c.detailsUrl ?? "");
  return { name: c.name ?? "", workflow: run?.workflow.name ?? "", state: done ? "completed" : "pending", conclusion: done ? c.conclusion ?? null : null, runId: run?.databaseId ?? (link?.kind === "run" ? link.number : null), startedAt: c.startedAt ?? "", completedAt: c.completedAt ?? "", url: c.detailsUrl ?? "", by: c.checkSuite?.app ? `app/${c.checkSuite.app.slug}` : null, ...c.checkSuite?.app?.databaseId ? { appId: c.checkSuite.app.databaseId } : {} };
};
var DETAILED = `${CONTEXT} ... on CheckRun { title summary text annotations(first: 20) { nodes { path location { start { line } } title message } } } ... on StatusContext { description }`;
var detailOf = (c) => c.context !== void 0 ? statusDetail(checkOf(c), c.description) : {
  ...checkOf(c),
  title: c.title ?? "",
  summary: c.summary ?? "",
  text: c.text ?? "",
  annotations: (c.annotations?.nodes ?? []).map((a) => `${a.path}:${a.location.start.line}: ${a.title ? `${a.title}: ` : ""}${a.message}`)
};
var CONTEXTS = (context) => `query($owner: String!, $name: String!, $oid: GitObjectID!, $endCursor: String) { repository(owner: $owner, name: $name) { object(oid: $oid) { ... on Commit { statusCheckRollup { contexts(first: 100, after: $endCursor) { nodes { ${context} } pageInfo { hasNextPage endCursor } } } } } } }`;
var PR_CHECKS = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { pullRequests(states: [OPEN, MERGED], first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { ${CONTEXT} } } } } } } } } } }`;
var DEPLOYMENTS = "query($owner: String!, $name: String!, $oid: GitObjectID!) { repository(owner: $owner, name: $name) { object(oid: $oid) { ... on Commit { deployments(first: 100, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { latestStatus { state environmentUrl } } } } } } }";
var HEAD_QUERY = "query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { defaultBranchRef { target { oid } } } }";
var DISCOVER = "query($owner: String!, $endCursor: String) { repositoryOwner(login: $owner) { repositories(first: 100, after: $endCursor, ownerAffiliations: [OWNER]) { nodes { nameWithOwner isArchived isFork viewerPermission } pageInfo { hasNextPage endCursor } } } }";
var BRANCH_QUERY = (paths) => `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { isArchived defaultBranchRef { name target { ... on Commit { oid statusCheckRollup { state } history(first: 100) { nodes { oid author { email } } } } } } ${paths.map((path2, i) => `f${i}: object(expression: ${JSON.stringify(`HEAD:${path2}`)}) { ... on Blob { text isTruncated } }`).join(" ")} } }`;
var PR_NODE = `number url title author { kind: __typename login } headRefName headRefOid baseRefName isDraft isCrossRepository labels(first: 100) { nodes { name } } mergeable mergeStateStatus reviewDecision createdAt updatedAt changedFiles files(first: 100) { nodes { path } } commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { ${CONTEXT} } } } } } }`;
var listedPr = ({ author, labels, reviewDecision, files, commits, ...pr2 }) => ({
  ...pr2,
  author: author && { login: author.kind === "Bot" ? `app/${author.login}` : author.login },
  labels: labels.nodes,
  reviewDecision: reviewDecision ?? "",
  files: files?.nodes ?? [],
  checks: (commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? []).map(checkOf)
});
var gone = (e) => /Could not resolve to a Repository/.test(String(e.stderr || e.message));
var othersOf = (e) => {
  let doc;
  try {
    doc = JSON.parse(String(e.stdout ?? ""));
  } catch {
    throw e;
  }
  if (!doc.data || !doc.errors?.length || !doc.errors.every(({ type, path: path2 }) => type === "NOT_FOUND" && path2?.length === 1)) throw e;
  return doc.data;
};
var DIGEST = "headRefOid state isDraft mergeable updatedAt reviews { totalCount } commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 1) { checkRunCountsByState { state count } statusContextCountsByState { state count } } } } } }";
var PR_LIST = "number,url,title,author,headRefName,headRefOid,baseRefName,isDraft,isCrossRepository,labels,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,createdAt,updatedAt,files,changedFiles";
var rolledUp = (c) => {
  if (c.context !== void 0) return checkOf({ context: c.context, state: c.state ?? "", createdAt: c.startedAt ?? "", targetUrl: c.targetUrl ?? "" });
  const run = githubLinks.parseWebUrl(c.detailsUrl ?? "");
  return { ...checkOf({ name: c.name ?? "", status: c.status ?? "", conclusion: c.conclusion ?? null, startedAt: c.startedAt ?? "", completedAt: c.completedAt ?? "", detailsUrl: c.detailsUrl ?? "" }), workflow: c.workflowName ?? "", runId: run?.kind === "run" ? run.number : null };
};
var ENDED = /* @__PURE__ */ new Set(["STARTUP_FAILURE", "STALE"]);
var BUCKETS = { pass: "SUCCESS", skipping: "SKIPPED", cancel: "CANCELLED", fail: "FAILURE" };
var PR_VIEW = "number,url,state,title,author,body,headRefName,headRefOid,baseRefName,isDraft,isCrossRepository,labels,mergeStateStatus,reviewDecision,autoMergeRequest,createdAt,closedAt,mergedAt,mergeCommit";
var HERE = "{owner}/{repo}";
var ownerName = (repo) => {
  const [owner = "", name = ""] = repo.split("/");
  return { owner, name };
};
var RULESET = '{target: (.target // "branch"), active: (.enforcement == "active"), bypassed: (.current_user_can_bypass == "always" or .current_user_can_bypass == "exempt"), include: (.conditions.ref_name.include // []), exclude: (.conditions.ref_name.exclude // []), rules: [.rules[]?.type], bypass: (if .bypass_actors == null then null else [.bypass_actors[] | {kind: .actor_type, id: .actor_id}] end)}';
var RUN = "{id, name, path, workflowId: .workflow_id, event, status, conclusion, attempt: .run_attempt, headSha: .head_sha, headRepository: (.head_repository.full_name // null), createdAt: .created_at, updatedAt: .updated_at, url: .html_url}";
var ALERTS = { dependabot: "dependabot/alerts?state=open", "code-scanning": "code-scanning/alerts?state=open", "secret-scanning": "secret-scanning/alerts?state=open&hide_secret=true" };
var UPDATES_QUERY = "query($owner: String!, $name: String!, $endCursor: String) { repository(owner: $owner, name: $name) { vulnerabilityAlerts(first: 100, after: $endCursor, states: OPEN) { pageInfo { hasNextPage endCursor } nodes { number dependabotUpdate { error { errorType } pullRequest { number state closedAt } } } } } }";
var POST = (at) => `{author: .user.login, association: .author_association, body: (.body // ""), at: ${at}, url: .html_url}`;
var refPath = (ref) => ref.split("/").map(encodeURIComponent).join("/");
var TEXTS = (repo, n, list) => `repos/${repo}/pulls/${n}/${list}`;
var ISSUE_TEXTS = (repo, n, list) => `repos/${repo}/issues/${n}/${list}`;
var path = (page) => {
  switch (page.kind) {
    case "issue":
      return `issues/${page.number}`;
    case "pullRequest":
      return `pull/${page.number}`;
    case "run":
      return `actions/runs/${page.number}`;
    case "commit":
      return `commit/${page.sha}`;
    case "checks":
      return `commit/${page.sha}/checks`;
    case "alert":
      return `security/${page.alert}/${page.number}`;
    case "rules":
      return "settings/rules";
    case "settings":
      return "settings";
  }
};
var githubLinks = {
  webUrl: (repo, page) => `https://${githubHost()}/${repo}/${path(page)}`,
  cloneUrl: (repo) => `https://${githubHost()}/${repo}.git`,
  origin: () => `https://${githubHost()}`,
  closingLine: (repo, n) => `Closes ${repo}#${n}`,
  parseRepository: githubOrigin,
  parseWebUrl: (url) => {
    const [, at = "", repo = "", path2, n, run] = /^https:\/\/([^/?#\\@]+)\/([^/?#]+\/[^/?#]+)\/(?:(issues|pull)\/([1-9][0-9]{0,15})$|actions\/runs\/([1-9][0-9]{0,15})(?:[/?#]|$))/.exec(url) ?? [];
    if (!onGithub(at) || !GITHUB_NAME.test(repo)) return void 0;
    const found = Number(n ?? run);
    if (!Number.isSafeInteger(found)) return void 0;
    return { repo, kind: path2 === "pull" ? "pullRequest" : path2 === "issues" ? "issue" : "run", number: found };
  }
};
var QUEUE = "query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { isMergeQueueEnabled isInMergeQueue mergeQueueEntry { jump position } timelineItems(last: 1, itemTypes: [REMOVED_FROM_MERGE_QUEUE_EVENT]) { nodes { ... on RemovedFromMergeQueueEvent { reason createdAt beforeCommit { oid } } } } } } }";
var ENQUEUE = "mutation($id: ID!, $head: GitObjectID!, $jump: Boolean!) { enqueuePullRequest(input: { pullRequestId: $id, expectedHeadOid: $head, jump: $jump }) { mergeQueueEntry { pullRequest { headRefOid } } } }";
var STACKS_API = "X-GitHub-Api-Version: 2026-03-10";
var DEQUEUE = "mutation($id: ID!) { dequeuePullRequest(input: { id: $id }) { clientMutationId } }";
var github = (run) => {
  const gh = (...args) => run(args);
  const graphql = (query, variables = {}, read = {}) => gh(
    "api",
    "graphql",
    ...read.paginate ? ["--paginate"] : [],
    "-f",
    `query=${query}`,
    ...Object.entries(variables).flatMap(([k, v]) => [typeof v === "string" ? "-f" : "-F", `${k}=${v}`]),
    ...read.jq === void 0 ? [] : ["--jq", read.jq]
  );
  const contexts = (repo, sha, context) => parsed(graphql(CONTEXTS(context), { ...ownerName(repo), oid: sha }, { paginate: true, jq: ".data.repository.object.statusCheckRollup // empty | .contexts.nodes[]" }));
  const nodeId = (repo, n) => gh("pr", "view", String(n), "-R", repo, "--json", "id", "--jq", ".id").trim();
  const texts = (path2, jq, cached) => cached ? conditional(run, path2, jq) : parsed(gh("api", path2, "--paginate", "--jq", jq));
  const posts = (path2, jq, cached) => attributed(gh, texts(path2, jq, cached));
  const dismiss = (repo, n, id, why) => {
    gh("api", "-X", "PUT", `${TEXTS(repo, n, "reviews")}/${id}/dismissals`, "-f", `message=${why}`, "-f", "event=DISMISS", "--silent");
  };
  const provider2 = {
    ...githubLinks,
    login: () => gh("api", "user", "--jq", ".login").trim(),
    account: (of) => {
      if (of && !validLogin(of.login)) throw new Error("no login of an account");
      const { id, login } = JSON.parse(gh("api", of ? `users/${of.login}` : "user", "--jq", "{id, login}"));
      return { host: githubHost(), id: String(id), login };
    },
    viewerPermission: (repo) => gh("repo", "view", repo, "--json", "viewerPermission", "--jq", ".viewerPermission").trim(),
    permission: (repo, login) => {
      if (!validLogin(login)) return "none";
      try {
        return JSON.parse(gh("api", `repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`)).permission;
      } catch (error) {
        if (/is not a user \(HTTP 404\)/.test(String(error.stderr ?? ""))) return "none";
        throw error;
      }
    },
    admins: (repo) => listed2(gh("api", "--paginate", `repos/${repo}/collaborators?permission=admin&per_page=100`, "--jq", ".[].login")),
    teamMembers: (org, team) => listed2(gh("api", `orgs/${org}/teams/${team}/members`, "--paginate", "--jq", ".[].login")),
    teamSlug: (orgId, team) => gh("api", `organizations/${orgId}/team/${team}`, "--jq", ".slug").trim(),
    ownerAccount: (repo) => JSON.parse(gh("api", `repos/${repo}`, "--jq", "{type: .owner.type, id: .owner.id}")),
    rateLimits: () => JSON.parse(gh("api", "rate_limit", "--jq", ".resources | {core, graphql}")),
    repository: (repo) => {
      const { admin, defaultBranch } = repositoryFacts(gh, repo);
      return { admin, defaultBranch };
    },
    // newest: the answer is one object, whose many keys are no full page.
    visibility: (repo) => visibilityOf(conditional(run, `repos/${repo}`, ".visibility | tojson", true)[0]),
    // The list names each ruleset; its conditions and rules come with the ruleset alone.
    // A ruleset deleted between the list and its read answers 404 and protects nothing; any other failed read throws.
    rulesets: (repo) => listed2(gh("api", "--paginate", `repos/${repo}/rulesets`, "--jq", ".[].id")).flatMap((id) => {
      try {
        return [JSON.parse(gh("api", `repos/${repo}/rulesets/${id}`, "--jq", RULESET))];
      } catch (error) {
        if (/HTTP 404/.test(error.stderr ?? "")) return [];
        throw error;
      }
    }),
    branchRules: (repo, branch, etags) => githubBranchRules((path2, jq) => conditional(run, path2, jq, false, etags), repo, branch),
    repositorySettings: (repo) => githubSettings(gh, repo),
    ...githubRuleChanges(run),
    // GitHub answers 404 for a repository without a release.
    latestRelease: (repo) => {
      try {
        return gh("api", `repos/${repo}/releases/latest`, "--jq", ".tag_name").trim() || null;
      } catch (error) {
        if (/HTTP 404/.test(error.stderr ?? "")) return null;
        throw error;
      }
    },
    previewUrl: (repo, commit) => {
      const { data } = JSON.parse(graphql(DEPLOYMENTS, { ...ownerName(repo), oid: commit }));
      return firstHttps((data.repository.object?.deployments?.nodes ?? []).map(({ latestStatus: s }) => s?.state === "SUCCESS" ? s.environmentUrl : null));
    },
    branchTip: (repo, branch) => gh("api", `repos/${repo}/git/ref/heads/${refPath(branch)}`, "--jq", ".object.sha").trim(),
    branchHead: (repo, branch) => JSON.parse(gh("api", `repos/${repo}/git/matching-refs/heads/${refPath(branch)}`)).find((r) => r.ref === `refs/heads/${branch}`)?.object.sha ?? null,
    commit: (repo, sha) => JSON.parse(gh("api", `repos/${repo}/commits/${sha}`, "--jq", "{message: .commit.message, date: (.commit.committer.date // null)}")),
    commitDate: (repo, sha) => gh("api", `repos/${repo}/commits/${sha}`, "--jq", ".commit.committer.date").trim(),
    commitParents: (repo, sha) => listed2(gh("api", `repos/${repo}/commits/${sha}`, "--jq", ".parents[].sha")),
    compareStatus: (repo, base, head, onePage) => gh("api", `repos/${repo}/compare/${refPath(base)}...${refPath(head)}${onePage ? "?per_page=1" : ""}`, "--jq", ".status").trim(),
    comparedFiles: (repo, base, head) => JSON.parse(gh("api", `repos/${repo}/compare/${refPath(base)}...${refPath(head)}`, "--jq", ".files | if . == null then null else map({path: .filename, previousPath: .previous_filename, status, additions, patch}) end")),
    treeFiles: (repo, ref) => listed2(gh("api", `repos/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`, "--jq", '.tree[] | select(.type == "blob") | .path')),
    treeLinks: (repo, sha) => JSON.parse(gh("api", `repos/${repo}/git/trees/${sha}?recursive=1`, "--jq", '{truncated, links: [.tree[] | select(.mode == "120000") | [.path, .sha]]}')),
    treeBlobs: (repo, sha, name) => JSON.parse(gh("api", `repos/${repo}/git/trees/${sha}?recursive=1`, "--jq", `{truncated, blobs: [.tree[] | select(.type == "blob" and .mode != "120000" and ((.path | split("/") | last) as $s | ($s | ascii_downcase) == ${JSON.stringify(name.toLowerCase())} or ($s | test("[^\\\\x00-\\\\x7f]")))) | [.path, .sha]]}`)),
    blobText: (repo, sha) => Buffer.from(gh("api", `repos/${repo}/git/blobs/${sha}`, "--jq", ".content"), "base64").toString(),
    folderFiles: (repo, path2) => listed2(gh("api", `repos/${repo}/contents/${path2}`, "--jq", 'if type == "array" then .[] | select(.type == "file") | .name else empty end')),
    rawFile: (repo, path2) => gh("api", "-H", "Accept: application/vnd.github.raw+json", `repos/${repo}/contents/${path2}`),
    triggerEvents: (...ask) => githubRepositoryEvents((path2, jq, newest) => conditional(run, path2, jq, newest), () => provider2)(...ask),
    pullRequests: (repo, { state, head, author, limit, closes }) => {
      const by = author === void 0 ? [] : author.startsWith("app/") ? ["--app", author.slice(4)] : ["--author", author];
      return JSON.parse(gh("pr", "list", "-R", repo, ...head === void 0 ? [] : ["--head", head], "--state", state, ...by, ...limit === void 0 ? [] : ["--limit", String(limit)], "--json", `number,title,url,headRefName,headRefOid,isCrossRepository,labels,createdAt,closedAt${closes ? ",closingIssuesReferences" : ""}`)).map(({ closingIssuesReferences: closing, ...pr2 }) => ({ ...pr2, ...closing && { closes: closing.map((i) => ({ repo: `${i.repository.owner.login}/${i.repository.name}`, number: i.number })) }, labels: pr2.labels.map((l) => ({ name: l.name })), closedAt: pr2.closedAt && !pr2.closedAt.startsWith("0001-") ? pr2.closedAt : null }));
    },
    openPullRequestList: (repo, limit) => JSON.parse(gh("pr", "list", "-R", repo, "--state", "open", "--limit", String(limit), "--json", PR_LIST)).map(({ statusCheckRollup, labels, author, ...pr2 }) => ({ ...pr2, author: author && { login: author.login }, labels: labels.map((l) => ({ name: l.name })), checks: (statusCheckRollup ?? []).map(rolledUp) })),
    pullRequest: (repo, n) => {
      const pr2 = JSON.parse(gh("pr", "view", String(n), "-R", repo, "--json", PR_VIEW));
      const { autoMergeRequest, mergeCommit, author, labels, ...rest } = pr2;
      const time2 = (at) => at && !at.startsWith("0001-") ? at : null;
      return { ...rest, author: author && { login: author.login }, labels: labels.map((l) => ({ name: l.name })), closedAt: time2(rest.closedAt), mergedAt: time2(rest.mergedAt), autoMerge: Boolean(autoMergeRequest), mergeCommit: mergeCommit?.oid ?? null };
    },
    pullRequestCommits: (repo, n) => listed2(gh("api", "--paginate", `repos/${repo}/pulls/${n}/commits?per_page=100`, "--jq", ".[].sha")),
    closingIssues: (repo, n) => JSON.parse(gh("pr", "view", String(n), "-R", repo, "--json", "closingIssuesReferences", "--jq", '[.closingIssuesReferences[] | {repo: (.repository.owner.login + "/" + .repository.name), number}]')),
    pullRequestState: (repo, n) => {
      const [state = "", merged] = gh("api", `repos/${repo}/pulls/${n}`, "--jq", '.state + " " + (.merged | tostring)').trim().split(" ");
      return { state, merged: merged === "true" };
    },
    testMerge: (repo, n) => {
      const [head = "", merge = ""] = gh("api", `repos/${repo}/pulls/${n}`, "--jq", '.head.sha, .merge_commit_sha // ""').split("\n");
      return { head, merge };
    },
    pullRequestFiles: (repo, n) => listed2(gh("api", "--paginate", `repos/${repo}/pulls/${n}/files?per_page=100`, "--jq", ".[] | .filename, (.previous_filename // empty)")),
    commitVerifications: (repo, n) => listed2(gh("api", "--paginate", `repos/${repo}/pulls/${n}/commits?per_page=100`, "--jq", ".[].commit.verification.verified")),
    createPullRequest: (repo, head, base, title, body) => run(["pr", "create", "-R", repo, "--head", head, "--base", base, "--title", title, "--body-file", "-"], body),
    editPullRequestBody: (repo, n, body) => {
      run(["pr", "edit", String(n), "-R", repo, "--body-file", "-"], body);
    },
    // https://cli.github.com/manual/gh_pr_edit: the token gh uses needs write access; GitHub Enterprise Server takes no upload.
    uploadPullRequestImages: (repo, n, bodyFile, files) => {
      gh("pr", "edit", String(n), "-R", repo, "--body-file", bodyFile, ...files.flatMap((f) => ["--attach", f]));
    },
    mergePullRequest: (repo, n, head) => {
      gh("pr", "merge", String(n), "-R", repo, "--squash", "--match-head-commit", head);
    },
    disableAutoMerge: (repo, n) => {
      gh("pr", "merge", String(n), "-R", repo, "--disable-auto");
    },
    // The REST calls of GitHub's stacked pull requests (https://docs.github.com/en/rest/pulls/stacks), which the gh stack extension makes
    // too, but from a clone: n joins the stack that holds `below`, or the two make one. Its parts are ready: createPullRequest opens none as a draft.
    stackPullRequest: (repo, below, n) => {
      const stacks = JSON.parse(gh("api", `repos/${repo}/stacks?pull_request=${below}`, "-H", STACKS_API));
      const open = stacks.find((s) => s.open);
      if (open?.pull_requests.some((p) => p.number === n)) return;
      run(["api", "-X", "POST", open ? `repos/${repo}/stacks/${open.number}/add` : `repos/${repo}/stacks`, "-H", STACKS_API, "--input", "-"], JSON.stringify({ pull_requests: open ? [n] : [below, n] }));
    },
    // The asynchronous merge is the only call that merges a stacked pull request, with the open ones below it, or queues them where the base has
    // a queue, which refuses merge_method, as it merges by its own (https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request-asynchronously);
    // sha pins the head for both. Its result comes while pending, so it is read for a moment; one still pending is read again by the next poll
    // (a second request answers 409 with the first one's id).
    mergeStack: (repo, n, head) => {
      const at = `repos/${repo}/pulls/${n}/merge-async`;
      const read = (path2, ...more) => JSON.parse(gh("api", path2, "-H", STACKS_API, ...more));
      const how = provider2.mergeQueue(repo, n).required ? ["-f", "merge_action=merge_queue"] : ["-f", "merge_method=squash", "-f", "merge_action=default"];
      let result;
      try {
        result = read(at, "-X", "PUT", "-f", `sha=${head}`, ...how);
      } catch (e) {
        if (/HTTP 409/.test(String(e.stderr ?? e))) return "pending";
        throw e;
      }
      for (let tries = 0; result.status === "pending" && result.details?.uuid && tries < 5; tries++) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1e3);
        result = read(`${at}/${result.details.uuid}`);
      }
      if (result.status === "failed") throw new Error(`merge of #${n} failed: ${result.details?.message ?? "no reason given"}`);
      return result.status === "merged" ? "merged" : result.status === "enqueued" ? "queued" : "pending";
    },
    // A pull request names its stack, null for none, and its position there from the bottom, which counts merged parts too.
    stackBelow: (repo, n) => {
      const position = Number(gh("api", `repos/${repo}/pulls/${n}`, "--jq", ".stack.position // 0"));
      if (!position) return null;
      if (position === 1) return [];
      const stacks = JSON.parse(gh("api", `repos/${repo}/stacks?pull_request=${n}`, "-H", STACKS_API));
      const parts = stacks.find((s) => s.open)?.pull_requests;
      if (!parts) throw new Error(`the open stack of #${n} is not listed`);
      return parts.slice(0, parts.findIndex((p) => p.number === n)).filter((p) => p.state === "open").map((p) => p.number);
    },
    // A pull request is an issue to the labels API, which creates a label repo lacks.
    addPullRequestLabel: (repo, n, name) => {
      gh("api", "-X", "POST", `repos/${repo}/issues/${n}/labels`, "-f", `labels[]=${name}`);
    },
    removePullRequestLabel: (repo, n, name) => {
      gh("api", "-X", "DELETE", `repos/${repo}/issues/${n}/labels/${encodeURIComponent(name)}`);
    },
    commentPullRequest: (repo, n, body) => run(["pr", "comment", String(n), "-R", repo, "--body-file", "-"], body).trim(),
    setPullRequestDraft: (repo, n, draft) => {
      gh("pr", "ready", String(n), "-R", repo, ...draft ? ["--undo"] : []);
    },
    pullRequestDraftedAt: (repo, n) => texts(ISSUE_TEXTS(repo, n, "events"), '.[] | select(.event == "convert_to_draft") | {at: .created_at}', true).at(-1)?.at ?? null,
    mergeQueue: (repo, n) => {
      const [required, queued, removed, front] = graphql(QUEUE, { ...ownerName(repo), n }, { jq: ".data.repository.pullRequest | .isMergeQueueEnabled, .isInMergeQueue, (.timelineItems.nodes[0] | if . == null then null else {reason, at: .createdAt, commit: (.beforeCommit.oid // null)} end | tojson), (.mergeQueueEntry | if . == null then null else .jump or .position <= 1 end)" }).split("\n");
      return { required: required === "true", queued: queued === "true", removed: queued !== "true" && removed ? JSON.parse(removed) : null, ...queued === "true" && (front === "true" || front === "false") ? { first: front === "true" } : {} };
    },
    // enqueuePullRequest adds it only when it can be added at once, never by turning auto-merge on, and fails otherwise.
    // GitHub refuses the front to a login without that right, so a refused jump is enqueued at the end.
    enqueuePullRequest: (repo, n, head, first = false) => {
      const id = nodeId(repo, n);
      const enqueue = (jump) => graphql(ENQUEUE, { id, head, jump }, { jq: '.data.enqueuePullRequest.mergeQueueEntry.pullRequest.headRefOid // ""' }).trim() || null;
      if (first) try {
        return enqueue(true);
      } catch {
      }
      return enqueue(false);
    },
    dequeuePullRequest: (repo, n) => {
      graphql(DEQUEUE, { id: nodeId(repo, n) });
    },
    pullRequestChecks: (n, repo) => {
      const args = ["pr", "checks", n, ...repo ? ["-R", repo] : [], "--json", "name,bucket,state,link,workflow"];
      let out;
      try {
        out = { status: 0, stdout: run(args), stderr: "" };
      } catch (e) {
        const failed = e;
        if (typeof failed.code === "string") throw new Error(`gh pr checks: ${failed.message}`);
        out = { status: failed.status ?? failed.signal ?? null, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
      }
      let checks;
      try {
        checks = JSON.parse(out.stdout);
      } catch {
        if (/no checks reported/.test(out.stderr)) return [];
        throw new Error(`gh pr checks exited ${out.status}: ${escaped(out.stderr.trim())}`);
      }
      return checks.map((c) => {
        const pending = c.bucket === "pending" && !ENDED.has(c.state);
        const run2 = githubLinks.parseWebUrl(c.link);
        return { name: c.name, workflow: c.workflow, state: pending ? "pending" : "completed", conclusion: pending ? null : c.state || (BUCKETS[c.bucket] ?? "FAILURE"), runId: run2?.kind === "run" ? run2.number : null, startedAt: "", completedAt: "", url: c.link, by: null };
      });
    },
    requestedReviewers: (repo, n) => JSON.parse(gh("api", `repos/${repo}/pulls/${n}/requested_reviewers`, "--jq", "{users: [.users[].login], teams: [.teams[].slug]}")),
    reviewersAt: (repo, n, head) => listed2(gh("api", "--paginate", `repos/${repo}/pulls/${n}/reviews?per_page=100`, "--jq", `.[] | select(.commit_id == "${head}" and (.state == "APPROVED" or .state == "CHANGES_REQUESTED")) | .user.login // empty`)),
    requestReviewers: (repo, n, { users, teams }) => {
      gh("api", "-X", "POST", `repos/${repo}/pulls/${n}/requested_reviewers`, ...users.flatMap((u) => ["-f", `reviewers[]=${u}`]), ...teams.flatMap((t) => ["-f", `team_reviewers[]=${t}`]));
    },
    reviews: (repo, n, cached) => posts(TEXTS(repo, n, "reviews"), `.[] | ${POST(".submitted_at")} + {state, ${NODE('(.body // "") != ""')}}`, cached).filter((r) => r.state !== "PENDING"),
    // A reply names its thread's opening comment as in_reply_to_id.
    reviewComments: (repo, n, cached) => posts(TEXTS(repo, n, "comments"), `.[] | ${POST(".created_at")} + {thread: ((.in_reply_to_id // .id) | tostring), bot: (.user.type == "Bot"), path: (.path // null), line: (.original_line // .line // null), commit: (.original_commit_id // null), ${NODE(CHANGED)}}`, cached),
    pullRequestComments: (repo, n, cached) => posts(ISSUE_TEXTS(repo, n, "comments"), `.[] | ${POST(".created_at")} + {${NODE(CHANGED)}}`, cached),
    pullRequestLabelEvents: (repo, n, cached) => texts(ISSUE_TEXTS(repo, n, "events"), '.[] | select((.event == "labeled" or .event == "unlabeled") and .label.name != null) | {event, label: .label.name, at: .created_at, by: (.actor.login // null)}', cached),
    unresolvedThreads: (repo, n) => {
      const { owner, name } = ownerName(repo ?? HERE);
      return parsed(gh("api", "graphql", "--paginate", "-f", `query=${THREADS}`, ...repo ? ["-f", `owner=${owner}`, "-f", `name=${name}`] : ["-F", `owner=${owner}`, "-F", `name=${name}`], "-F", `n=${n}`, "--jq", UNRESOLVED));
    },
    reviewPullRequest: (repo, n, head, body, comments) => {
      run(["api", "-X", "POST", `repos/${repo}/pulls/${n}/reviews`, "--input", "-", "--silent"], JSON.stringify({ commit_id: head, event: "COMMENT", body, comments: comments.map((c) => ({ ...c, side: "RIGHT" })) }));
    },
    // GitHub takes an approval of a head a push replaced meanwhile, so the head is read once it stands.
    approvePullRequest: (repo, n, head, body) => {
      const at = `repos/${repo}/pulls/${n}`;
      const id = run(["api", "-X", "POST", `${at}/reviews`, "--input", "-", "--jq", ".id"], JSON.stringify({ commit_id: head, event: "APPROVE", body })).trim();
      let now = "", unread;
      try {
        now = gh("api", at, "--jq", ".head.sha").trim();
      } catch (e) {
        unread = e;
      }
      if (now === head) return true;
      try {
        dismiss(repo, n, id, "The head is not the approved one");
      } catch {
        return null;
      }
      if (unread) throw unread;
      return false;
    },
    dismissApprovals: (repo, n, login, keep2) => conditional(run, TEXTS(repo, n, "reviews"), '.[] | select(.state == "APPROVED") | {id, head: .commit_id, author: .user.login, body: (.body // "")}').filter((r) => authorLogin(r.author) === authorLogin(login) && byAgent(r.body) && r.head !== keep2).map((r) => {
      dismiss(repo, n, r.id, "CedarLoom may not merge this now");
      return r.head;
    }),
    replyInThread: (repo, n, comment, body) => run(["api", "-X", "POST", `repos/${repo ?? HERE}/pulls/${n}/comments/${comment}/replies`, "--input", "-", "--jq", ".html_url"], JSON.stringify({ body })).trim(),
    resolveThread: (id) => {
      graphql(RESOLVE, { id });
    },
    runHeadRepository: (repo, id) => gh("api", `repos/${repo}/actions/runs/${id}`, "--jq", '.head_repository.full_name // ""').trim(),
    headRuns: (repo, head) => parsed(gh("api", "--paginate", `repos/${repo}/actions/runs?head_sha=${head}&per_page=100`, "--jq", `.workflow_runs[] | ${RUN}`)),
    branchRuns: (repo, branch) => parsed(gh("api", "--paginate", `repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=100`, "--jq", `.workflow_runs[] | ${RUN}`)),
    completedRuns: (repo, branch) => conditional(run, `repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&status=completed`, `.workflow_runs[] | ${RUN}`),
    activeWorkflows: (repo) => conditional(run, `repos/${repo}/actions/workflows`, '.workflows[] | select(.state == "active") | .id'),
    runJobs: (repo, id) => parsed(gh("api", "--paginate", `repos/${repo}/actions/runs/${id}/jobs?per_page=100`, "--jq", `.jobs[] | {id, name, conclusion, startedAt: .started_at, completedAt: .completed_at, steps: [.steps[]? | {name, conclusion, startedAt: .started_at, completedAt: .completed_at}]}`)),
    // GitHub says why a job ended only in its check run's annotations, whose id is the job's. A step can write one too, so only a
    // cancel counts for a job that ran a step.
    stoppedJobs: (repo, id) => {
      const jobs = parsed(gh("api", "--paginate", `repos/${repo}/actions/runs/${id}/jobs?per_page=100`, "--jq", '.jobs[] | select(.conclusion == "cancelled" or (.conclusion == "failure" and (.steps | length) == 0)) | {id, name, labels, endedAt: .completed_at, ran: ((.steps | length) > 0)}'));
      const stopped = [];
      for (const { id: job, name, labels, endedAt, ran } of jobs) {
        const said2 = parsed(gh("api", `repos/${repo}/check-runs/${job}/annotations`, "--jq", '.[] | select(.annotation_level == "failure") | .message | tojson'));
        const says = (text) => said2.some((m) => m.startsWith(text));
        if (says("Canceling since a higher priority waiting request")) return [];
        if (says("The run was canceled by @")) return jobs.map((j) => ({ name: j.name, endedAt: j.endedAt, by: "person", why: "its run was cancelled on request" }));
        if (says("The strategy configuration was canceled because")) stopped.push({ name, endedAt, by: "matrix", why: "its matrix was cancelled" });
        const runner2 = labels?.length ? `${labels.join(", ").replace(/[^\w.,: -]/g, "").slice(0, 80)} runner` : "runner";
        if (ran) continue;
        if (says("The job was not acquired by Runner")) stopped.push({ name, endedAt, by: "runner", why: `no ${runner2} was free` });
        else if (says("This request was automatically failed because there were no enabled runners online")) stopped.push({ name, endedAt, by: "blocked", why: `no ${runner2} was online for a day` });
        else if (says("No runner matching the specified labels")) stopped.push({ name, endedAt, by: "blocked", why: `there is no ${runner2}` });
        else if (says("The job was not started because")) stopped.push({ name, endedAt, by: "blocked", why: "GitHub refused to start it, for billing or a policy: its page gives the reason" });
      }
      return stopped;
    },
    jobLog: (repo, id) => gh("api", "--allow-escape-sequences", `repos/${repo}/actions/jobs/${id}/logs`),
    rerunFailed: (repo, id) => {
      gh("run", "rerun", String(id), "--failed", "-R", repo);
    },
    alerts: (repo, kind) => conditional(run, `repos/${repo}/${ALERTS[kind]}`, `.[] | {number, severity: ${kind === "dependabot" ? ".security_advisory.severity" : ".rule.security_severity_level"}, ecosystem: .dependency.package.ecosystem, package: .dependency.package.name, manifest: .dependency.manifest_path, patched: .security_vulnerability.first_patched_version.identifier, tool: .tool.name, createdAt: .created_at}`),
    // Only an admin may read the setting. GitHub answers 404 where it is off, and to one who may not know the repository's settings too.
    alertTool: (repo) => {
      try {
        const { enabled, paused } = JSON.parse(gh("api", `repos/${repo}/automated-security-fixes`));
        return enabled && !paused ? "on" : "off";
      } catch (e) {
        if (/HTTP 404/.test(status2(e)) && provider2.viewerPermission(repo) === "ADMIN") return "off";
        throw e;
      }
    },
    alertUpdates: (repo) => Object.fromEntries(parsed(graphql(UPDATES_QUERY, ownerName(repo), { paginate: true, jq: ".data.repository.vulnerabilityAlerts.nodes[]" })).map(({ number, dependabotUpdate: u }) => [number, {
      error: u?.error?.errorType ?? null,
      pr: u?.pullRequest ? { number: u.pullRequest.number, state: u.pullRequest.state.toLowerCase(), closedAt: u.pullRequest.closedAt } : null
    }])),
    ownerRepositories: (owner) => parsed(graphql(DISCOVER, { owner }, { paginate: true, jq: ".data.repositoryOwner.repositories.nodes[]" })),
    defaultBranch: (repo, paths) => {
      let out;
      try {
        out = graphql(BRANCH_QUERY(paths), ownerName(repo));
      } catch (e) {
        throw gone(e) ? new Error(REPOSITORY_GONE) : e;
      }
      const found = JSON.parse(out).data.repository;
      const ref = found.defaultBranchRef;
      if (!ref) return null;
      const target = ref.target;
      const head = target?.oid === void 0 ? null : { oid: target.oid, state: target.statusCheckRollup?.state ?? null, history: (target.history?.nodes ?? []).map((c) => ({ oid: c.oid, bot: /\[bot\]@/i.test(c.author?.email ?? "") })) };
      const files = paths.map((_, i) => {
        const blob = found[`f${i}`];
        if (!blob || !("text" in blob)) return null;
        return typeof blob.text !== "string" || blob.isTruncated ? false : blob.text;
      });
      return { name: ref.name, head, files, ...found.isArchived && { archived: true } };
    },
    defaultBranchHead: (repo) => JSON.parse(graphql(HEAD_QUERY, ownerName(repo))).data.repository.defaultBranchRef?.target?.oid ?? null,
    openPullRequests: (asks) => {
      const query = `query { ${asks.map(({ repo, list }, j) => {
        const { owner, name } = ownerName(repo);
        const prs = list > 0 ? `pullRequests(states: OPEN, first: ${list}, orderBy: { field: CREATED_AT, direction: DESC }) { totalCount nodes { ${PR_NODE} } }` : "pullRequests(states: OPEN) { totalCount }";
        return `r${j}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { isArchived ${prs} defaultBranchRef { target { ... on Commit { oid statusCheckRollup { state } } } } }`;
      }).join(" ")} }`;
      let found;
      try {
        found = JSON.parse(graphql(query)).data;
      } catch (e) {
        found = othersOf(e);
      }
      return asks.map(({ list }, j) => {
        const r = found[`r${j}`];
        if (!r) return null;
        const target = r.defaultBranchRef?.target;
        return { ...r.isArchived && { archived: true }, count: typeof r.pullRequests?.totalCount === "number" ? r.pullRequests.totalCount : null, prs: list > 0 && r.pullRequests?.nodes ? r.pullRequests.nodes.map(listedPr) : null, head: target?.oid === void 0 ? null : { oid: target.oid, state: target.statusCheckRollup?.state ?? null } };
      });
    },
    pageReads: (asks) => pageReads(gh, asks),
    projectFacts: (repos) => projectFacts(gh, repos),
    commitChecks: (repo, sha) => contexts(repo, sha, CONTEXT).map(checkOf),
    checkDetails: (repo, sha) => contexts(repo, sha, DETAILED).map(detailOf).filter((c) => c.runId === null),
    recentPullRequestChecks: (repo) => parsed(graphql(PR_CHECKS, ownerName(repo), { jq: ".data.repository.pullRequests.nodes[].commits.nodes[].commit.statusCheckRollup // empty | .contexts.nodes[]" })).map(checkOf),
    headFiles: (repo, numbers) => {
      const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${numbers.map((n) => `p${n}: pullRequest(number: ${n}) { headRefOid files(first: 100) { nodes { path } } }`).join(" ")} } }`;
      const found = JSON.parse(graphql(query, ownerName(repo))).data.repository;
      return numbers.flatMap((number) => {
        const got = found[`p${number}`];
        return got ? [{ number, head: got.headRefOid, files: (got.files?.nodes ?? []).map((f) => f.path) }] : [];
      });
    },
    pullRequestDigest: (repo, numbers) => graphql(`query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${numbers.map((n) => `p${n}: pullRequest(number: ${n}) { ${DIGEST} }`).join(" ")} } }`, ownerName(repo))
  };
  return provider2;
};

// node_modules/@cedarloom/providers/src/tracker/github/issues.mjs
var LIST = (repo, n, list) => `repos/${repo}/issues/${n}/${list}`;
var CLOSING = "query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { issue(number: $n) { state labels(first: 100) { nodes { name } } closedByPullRequestsReferences(first: 50, includeClosedPrs: true) { nodes { number state headRefName headRefOid isCrossRepository } } } } }";
var ISSUE2 = "query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { issue(number: $n) { state title createdAt updatedAt body labels(first: 100) { nodes { name } } assignees(first: 10) { nodes { login } } closedByPullRequestsReferences(first: 50) { nodes { state isCrossRepository } } } } }";
var POST2 = '{author: .user.login, association: .author_association, body: (.body // ""), at: .created_at, url: .html_url}';
var EDITS_QUERY = `query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { issueOrPullRequest(number: $n) { ... on Issue { ${ITEM_EDITS} } ... on PullRequest { ${ITEM_EDITS} } } } }`;
var EVENT = "{event, label: (.label.name // null), actor: (.actor.login // null), at: .created_at}";
var BLOCKER = '{repo: (.repository_url | sub("^.*/repos/"; "")), number, state: (.state | ascii_upcase)}';
var LISTED2 = "number,title,state,body,url,labels,assignees,author,createdAt,updatedAt,closedAt";
var VIEWED = "state,stateReason,title,body,labels,milestone,createdAt,updatedAt";
var time = (at) => at && !at.startsWith("0001-") ? at : null;
var NO_ISSUE = /Could not resolve to an issue/i;
var LABELED = "labels(first: 50) { nodes { name } } timelineItems(itemTypes: LABELED_EVENT, last: 50) { nodes { ... on LabeledEvent { createdAt label { name updatedAt } actor { __typename login } } } }";
var ORIGIN = "title body authorAssociation author { __typename login } labels(first: 100) { nodes { name } }";
var INVENTORY_PAGE = 50;
var INVENTORY_FIELDS = `number title body state stateReason url createdAt updatedAt closedAt author { __typename login } ${ITEM_EDITS}
  labels(first: 100) { nodes { name } } milestone { title number } assignees(first: 20) { nodes { login } }
  comments(first: 100) { totalCount nodes { id author { __typename login } body createdAt lastEditedAt url } }
  closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { number url state mergedAt } }`;
var INVENTORY_QUERY = `query($owner: String!, $name: String!, $first: Int!, $after: String, $states: [IssueState!]) {
  repository(owner: $owner, name: $name) { viewerPermission issues(first: $first, after: $after, states: $states, orderBy: { field: CREATED_AT, direction: ASC }) {
    pageInfo { hasNextPage endCursor } nodes { ${INVENTORY_FIELDS} } } } }`;
var SOLVED_FIELDS = "title body labels(first: 100) { nodes { name } } closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { title merged mergedAt baseRefOid mergeCommit { oid } baseRepository { nameWithOwner } changedFiles files(first: 100) { nodes { path changeType } } } }";
var isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var firstLine = (e) => {
  const x = e;
  return String(x.stderr || x.message || e).trim().split("\n")[0] ?? "";
};
var solvedPr = (p) => ({
  title: p.title,
  merged: p.merged,
  mergedAt: p.mergedAt,
  baseRefOid: p.baseRefOid,
  mergeCommit: p.mergeCommit?.oid ?? null,
  baseRepository: p.baseRepository?.nameWithOwner ?? null,
  changedFiles: p.changedFiles,
  files: (p.files?.nodes ?? []).map((f) => ({ path: f.path, deleted: f.changeType === "DELETED" }))
});
var COMMENT_FIELDS = `id fullDatabaseId url createdAt body author { __typename login } authorAssociation ${EDITS}`;
var TIMELINE_FIELDS = "kind: __typename ... on LabeledEvent { createdAt label { name } } ... on UnlabeledEvent { createdAt label { name } }";
var QUESTION_READ = `query($owner: String!, $name: String!, $n: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    nameWithOwner viewerPermission
    issueOrPullRequest(number: $n) {
      kind: __typename
      ... on Issue {
        id fullDatabaseId url state createdAt body author { login }
        labels(first: 100) { nodes { name } }
        includesCreatedEdit
        userContentEdits(last: 20) { pageInfo { hasPreviousPage } nodes { editedAt editor { login } diff } }
        comments(last: 100) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } }
        timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } }
      }
      ... on PullRequest {
        id fullDatabaseId url state createdAt body author { login }
        labels(first: 100) { nodes { name } }
        comments(last: 100) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } }
        reviews(last: 50) { nodes { author { login } authorAssociation body submittedAt state comments(last: 50) { nodes { author { login } authorAssociation body createdAt } } } }
        timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } }
      }
    }
  }
}`;
var QUESTION_COMMENTS_PAGE = `query($owner: String!, $name: String!, $n: Int!, $before: String!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $n) {
      ... on Issue { comments(last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } } }
      ... on PullRequest { comments(last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } } }
    }
  }
}`;
var QUESTION_TIMELINE_PAGE = `query($owner: String!, $name: String!, $n: Int!, $before: String!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $n) {
      ... on Issue { timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } } }
      ... on PullRequest { timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } } }
    }
  }
}`;
var questionComment = (c) => {
  const kept = editorsIn(c.userContentEdits).every((e) => e.author !== null && e.author === actorLogin(c.author));
  return { id: c.id, databaseId: c.fullDatabaseId ?? null, url: c.url, author: kept ? c.author?.login ?? null : null, association: c.authorAssociation, body: kept || !byAgent(c.body) ? c.body : "", at: c.createdAt };
};
function questionRead(gh, repo, n, label) {
  const [owner = "", name = ""] = repo.split("/");
  const query = (text, ...more) => JSON.parse(gh("api", "graphql", "-f", `query=${text}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `n=${n}`, ...more));
  const res = query(QUESTION_READ);
  const repository = res.data?.repository;
  const item = repository?.issueOrPullRequest;
  if (!repository || !item || item.kind !== "Issue" && item.kind !== "PullRequest") throw new Error(`${repo}#${n}: pull request or issue not found`);
  const labels = item.labels.nodes.map((l) => l.name);
  const same = (name2) => name2?.toLowerCase() === label.toLowerCase();
  const canContinue = item.state === "OPEN" && labels.some(same) && ["ADMIN", "MAINTAIN", "WRITE"].includes(repository.viewerPermission ?? "");
  const commentPages = [item.comments.nodes.filter((c) => c !== null)];
  let commentPage = item.comments.pageInfo;
  while (canContinue && commentPage.hasPreviousPage && typeof commentPage.startCursor === "string") {
    const prev = commentPage.startCursor;
    const next = query(QUESTION_COMMENTS_PAGE, "-f", `before=${prev}`);
    const page = next.data?.repository?.issueOrPullRequest?.comments;
    if (!page) break;
    commentPages.push(page.nodes.filter((c) => c !== null));
    if (page.pageInfo.startCursor === prev) break;
    commentPage = page.pageInfo;
  }
  let labelled = null;
  let unlabelled = null;
  const scanTimeline = (nodes) => {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i];
      if (!node || !node.createdAt || !same(node.label?.name)) continue;
      if (node.kind === "LabeledEvent" && labelled === null) labelled = node.createdAt;
      else if (node.kind === "UnlabeledEvent" && unlabelled === null) unlabelled = node.createdAt;
    }
  };
  scanTimeline(item.timelineItems.nodes);
  let timelinePage = item.timelineItems.pageInfo;
  while (canContinue && (labelled === null || unlabelled === null) && timelinePage.hasPreviousPage && typeof timelinePage.startCursor === "string") {
    const prev = timelinePage.startCursor;
    const next = query(QUESTION_TIMELINE_PAGE, "-f", `before=${prev}`);
    const page = next.data?.repository?.issueOrPullRequest?.timelineItems;
    if (!page) break;
    scanTimeline(page.nodes);
    if (page.pageInfo.startCursor === prev) break;
    timelinePage = page.pageInfo;
  }
  const reviews = [];
  for (const rev of item.reviews?.nodes ?? []) {
    if (!rev || rev.state === "PENDING") continue;
    if (rev.submittedAt !== null) reviews.push({ author: rev.author?.login ?? null, association: rev.authorAssociation, body: rev.body ?? "", at: rev.submittedAt, state: rev.state });
    for (const rc of rev.comments?.nodes ?? []) {
      if (!rc) continue;
      const at = rev.submittedAt !== null && Date.parse(rev.submittedAt) > Date.parse(rc.createdAt) ? rev.submittedAt : rc.createdAt;
      reviews.push({ author: rc.author?.login ?? null, association: rc.authorAssociation, body: rc.body ?? "", at });
    }
  }
  const edits = item.kind === "Issue" ? (item.userContentEdits?.nodes ?? []).filter((e) => e !== null).map((e) => ({ editedAt: e.editedAt, editor: e.editor?.login ?? null, diff: e.diff ?? null })) : void 0;
  const editsTruncated = item.kind === "Issue" && edits !== void 0 && edits.length > 0 && (item.userContentEdits?.pageInfo?.hasPreviousPage === true || item.includesCreatedEdit === false);
  return {
    repo: repository.nameWithOwner,
    viewer: res.data?.viewer?.login ?? "",
    viewerPermission: repository.viewerPermission,
    kind: item.kind,
    state: item.state,
    labels,
    needsHuman: { label, labelled, unlabelled },
    issue: {
      id: item.id,
      databaseId: item.fullDatabaseId ?? null,
      url: item.url,
      author: item.author?.login ?? null,
      body: item.body,
      at: item.createdAt,
      ...edits && edits.length > 0 ? { edits } : {},
      ...editsTruncated ? { editsTruncated: true } : {}
    },
    comments: commentPages.toReversed().flat().map(questionComment),
    reviews
  };
}
var githubIssues = (run) => {
  const gh = (...args) => run(args);
  const issueOf = (repo, n, query) => {
    const [owner = "", name = ""] = repo.split("/");
    try {
      return JSON.parse(gh("api", "graphql", "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `n=${n}`)).data.repository?.issue ?? null;
    } catch (e) {
      if (NO_ISSUE.test(String(e.stderr ?? ""))) return null;
      throw e;
    }
  };
  const read = (repo, n, list2, jq, cached) => cached ? conditional(run, LIST(repo, n, list2), jq) : parsed(gh("api", LIST(repo, n, list2), "--paginate", "--jq", jq));
  const aliased = (repo, fields) => {
    const [owner = "", name = ""] = repo.split("/");
    let out = "", failed = "exit status 0";
    try {
      out = gh("api", "graphql", "-f", `query=query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`, "-f", `owner=${owner}`, "-f", `name=${name}`);
    } catch (e) {
      const error = e;
      out = error.stdout ?? "";
      failed = error.stderr?.trim().split("\n")[0] || (typeof error.status === "number" ? `exit status ${error.status}` : error.message.split("\n")[0] ?? "");
    }
    let doc = {};
    try {
      const parsed2 = JSON.parse(out);
      if (isObject(parsed2)) doc = parsed2;
    } catch {
    }
    const repository = isObject(doc["data"]) ? doc["data"]["repository"] : null;
    if (!isObject(repository)) {
      const msg = Array.isArray(doc["errors"]) && isObject(doc["errors"][0]) ? String(doc["errors"][0]["message"]) : "";
      throw new Error(`gh api graphql: ${repo}: ${escaped(msg || failed)}`);
    }
    return repository;
  };
  const list = (repo, { state, label, search, limit }) => JSON.parse(gh("issue", "list", "-R", repo, ...label === void 0 ? [] : ["--label", label], "--state", state, ...search === void 0 ? [] : ["--search", search], "--limit", String(limit), "--json", LISTED2)).map(({ assignees, author, ...i }) => ({ ...i, ...assignees ? { assignees: assignees.map((a) => a.login) } : {}, ...author === void 0 ? {} : { author: author?.login || null }, closedAt: time(i.closedAt) }));
  return {
    list,
    inventory: (repo, state) => {
      const [owner = "", name = ""] = repo.split("/");
      const issues = [];
      const failures = [];
      let after2 = null;
      let complete = false;
      let viewerPermission = null;
      for (; ; ) {
        const args = [
          "api",
          "graphql",
          "-f",
          `query=${INVENTORY_QUERY}`,
          "-f",
          `owner=${owner}`,
          "-f",
          `name=${name}`,
          "-F",
          `first=${INVENTORY_PAGE}`,
          ...after2 ? ["-f", `after=${after2}`] : [],
          ...state !== "all" ? ["-f", `states[]=${state.toUpperCase()}`] : []
        ];
        const at = `page after ${after2 ?? "start"}`;
        let text;
        try {
          text = run(args);
        } catch (e) {
          const out = String(e.stdout ?? "");
          const err = firstLine(e);
          if (RATE_LIMIT.test(err) || !out.includes('"data"')) {
            failures.push({ at, error: err });
            break;
          }
          text = out;
        }
        let page;
        try {
          page = JSON.parse(text);
        } catch {
          failures.push({ at, error: "gh printed no JSON" });
          break;
        }
        const doc = isObject(page) ? page : {};
        for (const err of Array.isArray(doc["errors"]) ? doc["errors"] : []) failures.push({ at, error: isObject(err) ? String(err["message"]) : String(err) });
        const repository = isObject(doc["data"]) && isObject(doc["data"]["repository"]) ? doc["data"]["repository"] : null;
        if (typeof repository?.["viewerPermission"] === "string") viewerPermission = repository["viewerPermission"];
        const data = repository ? repository["issues"] : null;
        if (!isObject(data) || !Array.isArray(data["nodes"]) || !isObject(data["pageInfo"])) {
          failures.push({ at, error: "no issues in the response" });
          break;
        }
        const commentsOf = (node) => isObject(node["comments"]) && Array.isArray(node["comments"]["nodes"]) ? node["comments"]["nodes"].filter(isObject) : [];
        const nodes = data["nodes"].filter(isObject);
        let edits;
        try {
          edits = editorsOf(gh, nodes.flatMap(commentsOf).filter((c) => c["lastEditedAt"] !== null).map((c) => String(c["id"])));
        } catch (e) {
          failures.push({ at, error: firstLine(e) });
          break;
        }
        for (const node of nodes) {
          const { userContentEdits, timelineItems, ...issue } = node, comments = node["comments"];
          const login = (by) => ({ login: actorLogin(by) });
          issues.push({
            ...issue,
            author: login(node["author"]),
            editors: itemEditors({ userContentEdits, timelineItems }),
            comments: { ...isObject(comments) ? comments : {}, nodes: commentsOf(node).map(({ id, lastEditedAt, ...c }) => ({ ...c, author: login(c["author"]), editors: lastEditedAt === null ? [] : edits.get(String(id)) ?? [UNKNOWN_EDITOR] })) }
          });
          if (isObject(comments) && Array.isArray(comments["nodes"]) && Number(comments["totalCount"]) > comments["nodes"].length) failures.push({ at: `issue ${String(node["number"])}`, error: `${comments["nodes"].length} of ${String(comments["totalCount"])} comments fetched` });
        }
        const info = data["pageInfo"];
        if (info["hasNextPage"] !== true) {
          complete = true;
          break;
        }
        if (typeof info["endCursor"] !== "string" || info["endCursor"] === after2) {
          failures.push({ at, error: "a next page without a new cursor" });
          break;
        }
        after2 = info["endCursor"];
      }
      return { viewerPermission, complete, issues, failures };
    },
    solved: (repo, numbers) => {
      const issues = /* @__PURE__ */ new Map();
      let full = repo;
      for (let i = 0; i < numbers.length; i += 50) {
        const part = numbers.slice(i, i + 50);
        const query = `nameWithOwner ${part.map((n) => `i${n}: issue(number: ${n}) { ${SOLVED_FIELDS} }`).join(" ")}`;
        const repository = aliased(repo, query);
        full = String(repository["nameWithOwner"]);
        for (const n of part) {
          const raw = repository[`i${n}`];
          if (isObject(raw)) {
            const item = raw;
            issues.set(n, { title: item.title, body: item.body, labels: item.labels.nodes.map((l) => l.name), closedBy: item.closedByPullRequestsReferences.nodes.map(solvedPr) });
          }
        }
      }
      return { repo: full, issues };
    },
    updatedSince: (repo, since, limit) => JSON.parse(gh("api", `repos/${repo}/issues?state=all&since=${since}&per_page=${limit}`, "--jq", "[.[] | {number, url: .html_url, title, user: {login: .user.login}, labels: [.labels[].name], createdAt: .created_at, pullRequest: (.pull_request != null)}]")),
    view: (repo, n) => {
      const issue = JSON.parse(gh("issue", "view", String(n), "-R", repo, "--json", VIEWED));
      return { ...issue, stateReason: issue.stateReason || null, milestone: issue.milestone?.title ?? null };
    },
    read: (repo, n, withEditors = false) => {
      const item = JSON.parse(gh("api", `repos/${repo}/issues/${n}`, "--jq", `${POST2} + {number, title, state: (.state | ascii_upcase), labels: [.labels[] | {name}], repo: (.repository_url | sub("^.*/repos/"; "")), pullRequest: (.pull_request != null)}`));
      if (!withEditors) return { ...item, editors: [UNKNOWN_EDITOR] };
      const [owner = "", name = ""] = repo.split("/");
      const text = JSON.parse(gh("api", "graphql", "-f", `query=${EDITS_QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `n=${n}`)).data?.repository?.issueOrPullRequest;
      return { ...item, editors: itemEditors(text) };
    },
    closing: (repo, n) => {
      const issue = issueOf(repo, n, CLOSING);
      return issue && { state: issue.state, labels: issue.labels.nodes.map((l) => l.name), closedBy: issue.closedByPullRequestsReferences.nodes };
    },
    issue: (repo, n) => {
      const issue = issueOf(repo, n, ISSUE2);
      return issue && { state: issue.state, title: issue.title, body: issue.body, createdAt: issue.createdAt, updatedAt: issue.updatedAt, labels: issue.labels.nodes.map((l) => l.name), ...issue.assignees ? { assignees: issue.assignees.nodes.map((a) => a.login) } : {}, closedBy: issue.closedByPullRequestsReferences.nodes };
    },
    labelled: (items) => {
      const query = `query { ${items.map(({ repo, number }, j) => {
        const [owner = "", name = ""] = repo.split("/");
        return `t${j}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { issueOrPullRequest(number: ${number}) { ... on Issue { ${LABELED} } ... on PullRequest { ${LABELED} } } }`;
      }).join(" ")} }`;
      let data;
      try {
        data = JSON.parse(gh("api", "graphql", "-f", `query=${query}`)).data;
      } catch (e) {
        try {
          data = JSON.parse(String(e.stdout ?? "")).data;
        } catch {
          throw e;
        }
        if (!data) throw e;
      }
      return items.map((_, j) => {
        const item = data?.[`t${j}`]?.issueOrPullRequest;
        return item ? { labels: (item.labels?.nodes ?? []).map((l) => l.name), added: (item.timelineItems?.nodes ?? []).flatMap((e) => e?.label ? [{ label: e.label.name, labelUpdatedAt: e.label.updatedAt, at: e.createdAt, actor: actorLogin(e.actor) }] : []) } : null;
      });
    },
    origins: (repo, numbers) => {
      const found = aliased(repo, numbers.map((n) => `i${n}: issueOrPullRequest(number: ${n}) { ... on Issue { ${ORIGIN} } ... on PullRequest { ${ORIGIN} } }`).join(" "));
      return new Map(numbers.flatMap((n) => {
        const o = found[`i${n}`];
        if (!o?.labels) return [];
        const author = actorLogin(o.author);
        return [[n, { title: o.title, author, association: o.authorAssociation, bot: author?.endsWith("[bot]") === true, labels: o.labels.nodes.map((l) => l.name), body: o.body }]];
      }));
    },
    id: (repo, n) => gh("api", `repos/${repo}/issues/${n}`, "--jq", ".id").trim(),
    lastComment: (repo, n) => gh("issue", "view", String(n), "-R", repo, "--json", "comments", "--jq", '.comments[-1].body // ""'),
    create: (repo, title, labels, body) => run(["issue", "create", "-R", repo, "--title", title, ...labels.flatMap((l) => ["--label", l]), "--body-file", "-"], body).trim(),
    edit: (repo, n, { title, body, addLabels = [], removeLabels = [], milestone }) => {
      run([
        "issue",
        "edit",
        String(n),
        "-R",
        repo,
        ...title === void 0 ? [] : ["--title", title],
        ...addLabels.flatMap((l) => ["--add-label", l]),
        ...removeLabels.flatMap((l) => ["--remove-label", l]),
        ...milestone === void 0 ? [] : milestone === null ? ["--remove-milestone"] : ["--milestone", milestone],
        ...body === void 0 ? [] : ["--body-file", "-"]
      ], body);
    },
    close: (repo, n, { reason, duplicateOf, comment }) => {
      gh("issue", "close", String(n), "-R", repo, ...duplicateOf !== void 0 ? ["--duplicate-of", String(duplicateOf)] : reason !== void 0 ? ["--reason", reason] : [], ...comment === void 0 ? [] : ["--comment", comment]);
    },
    reopen: (repo, n) => {
      gh("issue", "reopen", String(n), "-R", repo);
    },
    // An older gh lacks --duplicate-of.
    canCloseAsDuplicate: () => gh("issue", "close", "--help").includes("--duplicate-of"),
    addLabel: (repo, n, name) => {
      gh("api", "-X", "POST", `repos/${repo}/issues/${n}/labels`, "-f", `labels[]=${name}`);
    },
    removeLabel: (repo, n, name) => {
      gh("api", "-X", "DELETE", `repos/${repo}/issues/${n}/labels/${encodeURIComponent(name)}`);
    },
    createLabel: (repo, { name, description, color }) => {
      gh("label", "create", name, "-R", repo, ...color === void 0 ? [] : ["--color", color], "--description", description);
    },
    login: () => gh("api", "user", "--jq", ".login").trim(),
    viewerPermission: (repo) => gh("repo", "view", repo, "--json", "viewerPermission", "--jq", ".viewerPermission").trim(),
    comments: (repo, n, cached) => attributed(gh, read(repo, n, "comments", `.[] | ${POST2} + {${NODE(CHANGED)}}`, cached)),
    comment: (repo, n, body) => run(["issue", "comment", String(n), "-R", repo, "--body-file", "-"], body).trim(),
    // GitHub serves an upload by its link to a browser's login alone, but signs the link in Markdown it renders for a login that may see it.
    picture: (repo, link, ms) => {
      const upload = /^https:\/\/([^/?#]+)\/user-attachments\/assets\/[0-9a-f-]{36}$/i.exec(link);
      if (!upload || upload[1].toLowerCase() !== githubHost()) return null;
      const signed = /"(https:\/\/private-user-images\.githubusercontent\.com\/[^"\s]+)"/.exec(run(["api", "markdown", "-f", `text=![](${link})`, "-f", "mode=gfm", "-f", `context=${repo}`], void 0, ms))?.[1];
      if (!signed) throw new Error("GitHub gave no signed link for it");
      return { url: signed.replaceAll("&amp;", "&"), headers: {} };
    },
    questionRead: (repo, n, label) => questionRead(gh, repo, n, label),
    triggerEvents: githubIssueEvents((path2, jq, newest) => conditional(run, path2, jq, newest), list),
    events: (repo, n, cached) => read(repo, n, "events", `.[] | ${EVENT}`, cached),
    timeline: (repo, n) => read(repo, n, "timeline", `.[] | ${EVENT}`, false),
    labelNames: (repo) => {
      const out = gh("label", "list", "-R", repo, "--limit", "1000", "--json", "name").trim();
      try {
        return JSON.parse(out || "[]").map((l) => l.name);
      } catch (e) {
        throw new Error(`gh label list -R ${repo}: ${escaped(e.message)}`);
      }
    },
    blockers: (repo, n, cached) => read(repo, n, "dependencies/blocked_by", `.[] | ${BLOCKER} + {stateReason: (.state_reason // null | if . then ascii_upcase else . end)}`, cached),
    blocking: (repo, n) => read(repo, n, "dependencies/blocking", `.[] | ${BLOCKER}`, false),
    addBlocker: (repo, n, id) => {
      if (!/^\d+$/.test(id)) throw new Error(`no issue id for blocker ${id}`);
      gh("api", "-X", "POST", LIST(repo, n, "dependencies/blocked_by"), "-F", `issue_id=${id}`);
    },
    removeBlocker: (repo, n, id) => {
      if (!/^\d+$/.test(id)) throw new Error(`no issue id for blocker ${id}`);
      gh("api", "-X", "DELETE", `${LIST(repo, n, "dependencies/blocked_by")}/${id}`);
    }
  };
};

// node_modules/@cedarloom/providers/src/session/run.mjs
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
var ownUrl = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/providers/src/session/run.mjs";
var SELF = fileURLToPath(ownUrl);
var BRIDGE = fileURLToPath(new URL("../../../extensions/src/session.mjs", ownUrl));
var PACKAGED = { orca: "../../../session-orca/src/orca.mjs" };
function command(provider2) {
  if (PROVIDERS.includes(provider2)) return [process.execPath, [fileURLToPath(new URL(PACKAGED[provider2] ?? `${provider2}.mjs`, ownUrl))]];
  if (parseExtensionProvider(provider2)) return [process.execPath, [SELF, provider2]];
  throw new Error(`the session provider ${escaped(provider2)} is none of ${PROVIDERS.join(", ")} and no <extension id>/<provider>`);
}
if (false) {
  const [provider2, ...args] = process.argv.slice(2);
  try {
    if (!provider2 || !args.length) throw new Error("usage: node run.mjs <provider> <subcommand> [arguments]");
    const [file, lead] = command(provider2);
    const run = spawnSync(file, [...PROVIDERS.includes(provider2) ? lead : [BRIDGE, provider2], ...args], { stdio: "inherit", windowsHide: true });
    if (run.error) throw run.error;
    process.exitCode = run.status ?? 2;
  } catch (e) {
    process.stderr.write(`${e.message}
`);
    process.exitCode = 2;
  }
}

// node_modules/@cedarloom/providers/src/tracker/text-history.mjs
var warn2 = (line) => {
  console.error(line);
};
var onHistoryCut = (say) => {
  warn2 = say;
};

// node_modules/@cedarloom/providers/src/registry.mjs
var ownUrl2 = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/providers/src/registry.mjs";
var unguarded = (providers) => {
  const open = HOSTED.filter((c) => !status(c, providers[c]).guarded).map((c) => `the ${c} provider ${providers[c]}`);
  return open.length ? `no worker starts: the guard does not cover ${open.join(" or ")}` : null;
};
var LOOKUP = { session: command };
var provider = (capability, name) => LOOKUP[capability](name);
var load = createRequire(ownUrl2);
var azure = {
  issues: () => load("@cedarloom/tracker-azure/issues"),
  repository: () => load("@cedarloom/tracker-azure/repository")
};
var gitea = {
  issues: () => load("@cedarloom/tracker-gitea/issues"),
  repository: () => load("@cedarloom/tracker-gitea/repository")
};
var gitlab = {
  issues: () => load("@cedarloom/tracker-gitlab/issues"),
  repository: () => load("@cedarloom/tracker-gitlab/repository")
};
var jira = () => load("@cedarloom/tracker-jira/issues");
var linear = () => load("@cedarloom/tracker-linear/issues");
var HOSTS = {
  repository: {
    github: (run = budget) => github(run),
    gitlab: (run) => gitlab.repository().gitlab(run),
    gitea: (run) => gitea.repository().giteaRepository(run),
    forgejo: (run) => gitea.repository().forgejoRepository(run),
    azure: (run) => azure.repository().azureRepository(run)
  },
  issues: {
    github: (run = budget) => githubIssues(run),
    linear: (run) => linear().linearIssues(run),
    jira: (run) => jira().jiraIssues(run),
    gitlab: (run) => gitlab.issues().gitlabIssues(run),
    gitea: (run) => gitea.issues().giteaIssues(run),
    forgejo: (run) => gitea.issues().forgejoIssues(run),
    azure: (run) => azure.issues().azureIssues(run)
  }
};
var LINKS = {
  github: () => githubLinks,
  gitlab: () => gitlab.repository().gitlabLinks,
  gitea: () => gitea.repository().giteaLinks,
  forgejo: () => gitea.repository().forgejoLinks,
  azure: () => azure.repository().azureLinks
};
var PROGRAMS = { github: ghProgram, gitlab: () => process.execPath, gitea: () => process.execPath, forgejo: () => process.execPath, azure: () => process.execPath };
var made = (capability, makers, name, run) => {
  status(capability, name);
  const maker = Object.hasOwn(makers, name) ? makers[name] : void 0;
  if (!maker) throw new Error(`${capability}: ${name} has no provider`);
  return maker(run);
};
var links = (name) => {
  status("repository", name);
  const found = Object.hasOwn(LINKS, name) ? LINKS[name] : void 0;
  if (!found) throw new Error(`repository: ${name} has no links`);
  return found();
};
var jiraSite = () => {
  if (!process.env["JIRA_URL"]) return null;
  const { base, gateway } = jira().config();
  return gateway ? null : new URL(base).href.replace(/\/+$/, "");
};
var HOST_OF = {
  github: githubHost,
  gitlab: () => gitlabBase().url.host,
  gitea: () => giteaBase("gitea").url.host,
  forgejo: () => giteaBase("forgejo").url.host,
  azure: () => azureConfig().host,
  jira: () => new URL(jira().config().base).host,
  linear: () => new URL(`https://${linearHost()}`).host
};
var called = (name, host) => name === "github" ? "GitHub" : host;
var pausedAt = (name) => {
  const host = HOST_OF[name](), pause = hostPauses.get(host);
  return pause && Date.now() < pause.until ? `${called(name, host)} calls paused ${pause.why ?? AFTER_LIMIT}` : null;
};
var holdHost = (name, at) => {
  const host = HOST_OF[name](), line = called(name, host);
  if (at <= (hostPauses.get(host)?.until ?? 0)) return null;
  hostPauses.set(host, { until: at, why: `to keep the ${line} budget` });
  return line;
};
var hostProgram = (capability, name) => {
  status(capability, name);
  return Object.hasOwn(PROGRAMS, name) ? PROGRAMS[name]() : void 0;
};
var originMatch = (url) => {
  const found = originOf(url);
  return found && { repo: found.repo, links: links(found.provider) };
};
var hosted = (names, run) => {
  const repoRun = typeof run === "function" ? names.repository === "github" ? run : void 0 : run?.repository;
  const issueRun = typeof run === "function" ? names.issues === "github" ? run : void 0 : run?.issues;
  return {
    repository: made("repository", HOSTS.repository, names.repository, repoRun),
    issues: made("issues", HOSTS.issues, names.issues, issueRun)
  };
};
var repositoryWithin = (names, ms) => {
  const own = names.repository === "github" ? budget : load("./tracker/http.mjs").httpRunner();
  return hosted(names, { repository: (args, input) => own(args, input, ms) }).repository;
};
var loadPictures = (...args) => load("./tracker/pictures.mjs").loadPictures(...args);
var postedText = (name, text) => name === "gitlab" ? gitlab.repository().inert(text) : text;
var posting = (names, run) => {
  const { repository, issues } = hosted(names, run);
  const text = (given2) => postedText(names.issues, given2);
  return {
    repository,
    issues: {
      ...issues,
      create: (repo, title, labels, body) => issues.create(repo, title, labels, text(body)),
      edit: (repo, n, change) => {
        issues.edit(repo, n, change.body === void 0 ? change : { ...change, body: text(change.body) });
      },
      comment: (repo, n, body) => issues.comment(repo, n, text(body)),
      close: (repo, n, how) => {
        issues.close(repo, n, how.comment === void 0 ? how : { ...how, comment: text(how.comment) });
      }
    }
  };
};

export {
  writers,
  runner,
  aheadRunner,
  standalone,
  calls,
  onRateLimit,
  budget,
  onHistoryCut,
  unguarded,
  provider,
  links,
  jiraSite,
  pausedAt,
  holdHost,
  hostProgram,
  originMatch,
  hosted,
  repositoryWithin,
  loadPictures,
  postedText,
  posting
};

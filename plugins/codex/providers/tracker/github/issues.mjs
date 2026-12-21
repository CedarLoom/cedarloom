import { escaped, RATE_LIMIT } from "../../../core/policy.mjs";
import { conditional, parsed } from "./repository.mjs";
import { githubIssueEvents } from "./issue-events.mjs";
import { UNKNOWN_EDITOR } from "../contract.mjs";
const LIST = (repo, n, list) => `repos/${repo}/issues/${n}/${list}`;
const CLOSING = "query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { issue(number: $n) { state labels(first: 100) { nodes { name } } closedByPullRequestsReferences(first: 50, includeClosedPrs: true) { nodes { number state headRefName headRefOid isCrossRepository } } } } }";
const ISSUE = "query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { issue(number: $n) { state title createdAt updatedAt body labels(first: 100) { nodes { name } } assignees(first: 10) { nodes { login } } closedByPullRequestsReferences(first: 50) { nodes { state isCrossRepository } } } } }";
const POST = '{author: .user.login, association: .author_association, editors: (if .updated_at == .created_at then [] else [{author: null, association: "NONE"}] end), body: (.body // ""), at: .created_at, url: .html_url}';
const EDITS_QUERY = "query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { issueOrPullRequest(number: $n) { ... on Issue { userContentEdits(first: 100) { pageInfo { hasNextPage } nodes { editor { login } } } } ... on PullRequest { userContentEdits(first: 100) { pageInfo { hasNextPage } nodes { editor { login } } } } } } }";
const EVENT = "{event, label: (.label.name // null), actor: (.actor.login // null), at: .created_at}";
const BLOCKER = '{repo: (.repository_url | sub("^.*/repos/"; "")), number, state: (.state | ascii_upcase)}';
const LISTED = "number,title,state,body,url,labels,assignees,createdAt,updatedAt,closedAt";
const VIEWED = "state,stateReason,title,body,labels,milestone,createdAt,updatedAt";
const time = (at) => at && !at.startsWith("0001-") ? at : null;
const NO_ISSUE = /Could not resolve to an issue/i;
const LABELED = "labels(first: 50) { nodes { name } } timelineItems(itemTypes: LABELED_EVENT, last: 50) { nodes { ... on LabeledEvent { createdAt label { name updatedAt } actor { __typename login } } } }";
const INVENTORY_PAGE = 50;
const INVENTORY_FIELDS = `number title body state stateReason url createdAt updatedAt closedAt author { login }
  labels(first: 100) { nodes { name } } milestone { title number } assignees(first: 20) { nodes { login } }
  comments(first: 100) { totalCount nodes { author { login } body createdAt url } }
  closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { number url state mergedAt } }`;
const INVENTORY_QUERY = `query($owner: String!, $name: String!, $first: Int!, $after: String, $states: [IssueState!]) {
  repository(owner: $owner, name: $name) { viewerPermission issues(first: $first, after: $after, states: $states, orderBy: { field: CREATED_AT, direction: ASC }) {
    pageInfo { hasNextPage endCursor } nodes { ${INVENTORY_FIELDS} } } } }`;
const SOLVED_FIELDS = "title body closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { title merged mergedAt baseRefOid mergeCommit { oid } baseRepository { nameWithOwner } changedFiles files(first: 100) { nodes { path changeType } } } }";
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const actorLogin = (actor) => {
  if (!actor || typeof actor.login !== "string" || !actor.login) return null;
  return actor["__typename"] === "Bot" && !actor.login.endsWith("[bot]") ? `${actor.login}[bot]` : actor.login;
};
const firstLine = (e) => {
  const x = e;
  return String(x.stderr || x.message || e).trim().split("\n")[0] ?? "";
};
const solvedPr = (p) => ({
  title: p.title,
  merged: p.merged,
  mergedAt: p.mergedAt,
  baseRefOid: p.baseRefOid,
  mergeCommit: p.mergeCommit?.oid ?? null,
  baseRepository: p.baseRepository?.nameWithOwner ?? null,
  changedFiles: p.changedFiles,
  files: (p.files?.nodes ?? []).map((f) => ({ path: f.path, deleted: f.changeType === "DELETED" }))
});
const COMMENT_FIELDS = "id fullDatabaseId url createdAt body author { login } authorAssociation";
const TIMELINE_FIELDS = "kind: __typename ... on LabeledEvent { createdAt label { name } } ... on UnlabeledEvent { createdAt label { name } }";
const QUESTION_READ = `query($owner: String!, $name: String!, $n: Int!) {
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
const QUESTION_COMMENTS_PAGE = `query($owner: String!, $name: String!, $n: Int!, $before: String!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $n) {
      ... on Issue { comments(last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } } }
      ... on PullRequest { comments(last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${COMMENT_FIELDS} } } }
    }
  }
}`;
const QUESTION_TIMELINE_PAGE = `query($owner: String!, $name: String!, $n: Int!, $before: String!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $n) {
      ... on Issue { timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } } }
      ... on PullRequest { timelineItems(itemTypes: [LABELED_EVENT, UNLABELED_EVENT], last: 100, before: $before) { pageInfo { hasPreviousPage startCursor } nodes { ${TIMELINE_FIELDS} } } }
    }
  }
}`;
const questionComment = (c) => ({ id: c.id, databaseId: c.fullDatabaseId ?? null, url: c.url, author: c.author?.login ?? null, association: c.authorAssociation, body: c.body, at: c.createdAt });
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
const githubIssues = (run) => {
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
  const list = (repo, { state, label, search, limit }) => JSON.parse(gh("issue", "list", "-R", repo, ...label === void 0 ? [] : ["--label", label], "--state", state, ...search === void 0 ? [] : ["--search", search], "--limit", String(limit), "--json", LISTED)).map(({ assignees, ...i }) => ({ ...i, ...assignees ? { assignees: assignees.map((a) => a.login) } : {}, closedAt: time(i.closedAt) }));
  return {
    list,
    inventory: (repo, state) => {
      const [owner = "", name = ""] = repo.split("/");
      const issues = [];
      const failures = [];
      let after = null;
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
          ...after ? ["-f", `after=${after}`] : [],
          ...state !== "all" ? ["-f", `states[]=${state.toUpperCase()}`] : []
        ];
        const at = `page after ${after ?? "start"}`;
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
        for (const node of data["nodes"]) {
          if (!isObject(node)) continue;
          issues.push(node);
          const comments = node["comments"];
          if (isObject(comments) && Array.isArray(comments["nodes"]) && Number(comments["totalCount"]) > comments["nodes"].length) failures.push({ at: `issue ${String(node["number"])}`, error: `${comments["nodes"].length} of ${String(comments["totalCount"])} comments fetched` });
        }
        const info = data["pageInfo"];
        if (info["hasNextPage"] !== true) {
          complete = true;
          break;
        }
        if (typeof info["endCursor"] !== "string" || info["endCursor"] === after) {
          failures.push({ at, error: "a next page without a new cursor" });
          break;
        }
        after = info["endCursor"];
      }
      return { viewerPermission, complete, issues, failures };
    },
    solved: (repo, numbers) => {
      const [owner = "", name = ""] = repo.split("/");
      const issues = /* @__PURE__ */ new Map();
      let full = repo;
      for (let i = 0; i < numbers.length; i += 50) {
        const part = numbers.slice(i, i + 50);
        const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { nameWithOwner ${part.map((n) => `i${n}: issue(number: ${n}) { ${SOLVED_FIELDS} }`).join(" ")} } }`;
        let out = "", failed = "exit status 0";
        try {
          out = gh("api", "graphql", "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`);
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
        full = String(repository["nameWithOwner"]);
        for (const n of part) {
          const raw = repository[`i${n}`];
          if (isObject(raw)) {
            const item = raw;
            issues.set(n, { title: item.title, body: item.body, closedBy: item.closedByPullRequestsReferences.nodes.map(solvedPr) });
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
      const item = JSON.parse(gh("api", `repos/${repo}/issues/${n}`, "--jq", `${POST} + {number, title, state: (.state | ascii_upcase), labels: [.labels[] | {name}], repo: (.repository_url | sub("^.*/repos/"; "")), pullRequest: (.pull_request != null)}`));
      if (!withEditors) return { ...item, editors: [UNKNOWN_EDITOR] };
      const [owner = "", name = ""] = repo.split("/");
      const edits = JSON.parse(gh("api", "graphql", "-f", `query=${EDITS_QUERY}`, "-f", `owner=${owner}`, "-f", `name=${name}`, "-F", `n=${n}`)).data?.repository?.issueOrPullRequest?.userContentEdits;
      const editors = !edits || edits.pageInfo.hasNextPage ? [UNKNOWN_EDITOR] : edits.nodes.map((e) => e?.editor ? { author: e.editor.login, association: "NONE" } : UNKNOWN_EDITOR);
      return { ...item, editors };
    },
    closing: (repo, n) => {
      const issue = issueOf(repo, n, CLOSING);
      return issue && { state: issue.state, labels: issue.labels.nodes.map((l) => l.name), closedBy: issue.closedByPullRequestsReferences.nodes };
    },
    issue: (repo, n) => {
      const issue = issueOf(repo, n, ISSUE);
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
    createLabel: (repo, { name, description, color }, force = false) => {
      gh("label", "create", name, "-R", repo, ...force ? ["--force"] : [], ...color === void 0 ? [] : ["--color", color], "--description", description);
    },
    login: () => gh("api", "user", "--jq", ".login").trim(),
    viewerPermission: (repo) => gh("repo", "view", repo, "--json", "viewerPermission", "--jq", ".viewerPermission").trim(),
    comments: (repo, n, cached) => read(repo, n, "comments", `.[] | ${POST}`, cached),
    comment: (repo, n, body) => run(["issue", "comment", String(n), "-R", repo, "--body-file", "-"], body).trim(),
    questionRead: (repo, n, label) => questionRead(gh, repo, n, label),
    triggerEvents: githubIssueEvents((path, jq, newest) => conditional(run, path, jq, newest), list),
    events: (repo, n, cached) => read(repo, n, "events", `.[] | ${EVENT}`, cached),
    timeline: (repo, n) => read(repo, n, "timeline", `.[] | ${EVENT}`, false),
    labelNames: (repo) => JSON.parse(gh("label", "list", "-R", repo, "--limit", "1000", "--json", "name")).map((l) => l.name),
    blockers: (repo, n, cached) => read(repo, n, "dependencies/blocked_by", `.[] | ${BLOCKER}`, cached),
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
export {
  githubIssues
};

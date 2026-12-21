import { issueMatch, trackerEvents } from "../issue-events.mjs";
import { named, questionReadOf } from "../question-read.mjs";
import { UNKNOWN_EDITOR } from "../contract.mjs";
import { firstErrorLine, httpError, httpRunner, json, parseSearch } from "../http.mjs";
const CLOSED_TYPES = /* @__PURE__ */ new Set(["completed", "canceled"]);
const stateOf = (type) => CLOSED_TYPES.has(type) ? "CLOSED" : "OPEN";
const reasonOf = (state) => state.type === "completed" ? "COMPLETED" : state.type === "canceled" ? /duplicate/i.test(state.name) ? "DUPLICATE" : "NOT_PLANNED" : null;
const userLogin = (user) => user?.email || null;
const associationOf = (user) => user?.admin ? "OWNER" : "NONE";
const descriptionEditors = (history) => {
  if (!history || history.pageInfo?.hasNextPage !== false) return [UNKNOWN_EDITOR];
  return history.nodes.filter((h) => h.updatedDescription).flatMap((h) => {
    const who = [...h.descriptionUpdatedBy ?? [], ...h.actors ?? [], ...h.actor ? [h.actor] : []];
    const hidden = h.actorId && !h.actor ? [UNKNOWN_EDITOR] : [];
    return who.length || hidden.length ? [...hidden, ...who.map((u) => ({ author: userLogin(u), association: associationOf(u) }))] : [UNKNOWN_EDITOR];
  });
};
const issueKey = (repo, n) => `${repo}-${n}`;
const isMissing = (errors) => (errors ?? []).some((e) => /entity not found/i.test(e.message ?? ""));
const endpoint = () => {
  const host = (process.env["LINEAR_HOST"] || "api.linear.app").replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return `https://${host}/graphql`;
};
const authHeaders = () => {
  const key = process.env["LINEAR_API_KEY"];
  if (!key) return {};
  return { Authorization: key.startsWith("lin_oauth_") ? `Bearer ${key}` : key };
};
function closingPr(attachment) {
  const match = /^https?:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/(\d+)(?:[/?#]|$)/.exec(attachment.url);
  if (!match) return null;
  const meta = attachment.metadata ?? {};
  const number = typeof meta["number"] === "number" ? meta["number"] : Number(match[1]);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  const rawStatus = String(meta["status"] ?? "open").toLowerCase();
  const state = rawStatus === "merged" ? "MERGED" : rawStatus === "closed" ? "CLOSED" : "OPEN";
  return {
    number,
    state,
    headRefName: typeof meta["branch"] === "string" ? meta["branch"] : "",
    headRefOid: typeof meta["headSha"] === "string" ? meta["headSha"] : "",
    isCrossRepository: Boolean(meta["isCrossRepository"])
  };
}
function solvedAttachment(attachment) {
  const match = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/(\d+)(?:[/?#]|$)/.exec(attachment.url);
  if (!match?.[1]) return null;
  const meta = attachment.metadata ?? {};
  const rawStatus = String(meta["status"] ?? "open").toLowerCase();
  const merged = rawStatus === "merged";
  return {
    title: typeof meta["title"] === "string" ? meta["title"] : "",
    merged,
    mergedAt: typeof meta["mergedAt"] === "string" ? meta["mergedAt"] : null,
    baseRefOid: typeof meta["baseSha"] === "string" ? meta["baseSha"] : "",
    mergeCommit: typeof meta["mergeCommitSha"] === "string" ? meta["mergeCommitSha"] : null,
    baseRepository: match[1],
    changedFiles: typeof meta["changedFiles"] === "number" ? meta["changedFiles"] : 0,
    files: []
  };
}
function historyEvents(nodes) {
  const sorted = [...nodes].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const out = [];
  for (const h of sorted) {
    const actor = userLogin(h.actor);
    for (const label of h.addedLabels ?? []) out.push({ event: "labeled", label: label.name, actor, at: h.createdAt });
    for (const label of h.removedLabels ?? []) out.push({ event: "unlabeled", label: label.name, actor, at: h.createdAt });
    const assignee = userLogin(h.toAssignee ?? void 0);
    if (assignee !== null) out.push({ event: "assigned", label: null, actor, at: h.createdAt, to: assignee });
    if (h.fromState && h.toState?.name) out.push({ event: "moved", label: null, actor, at: h.createdAt, to: h.toState.name });
    if (h.fromState && h.toState) {
      const fromClosed = CLOSED_TYPES.has(h.fromState.type);
      const toClosed = CLOSED_TYPES.has(h.toState.type);
      if (!fromClosed && toClosed) out.push({ event: "closed", label: null, actor, at: h.createdAt });
      else if (fromClosed && !toClosed) out.push({ event: "reopened", label: null, actor, at: h.createdAt });
    }
  }
  return out;
}
const LIST_QUERY = "query($filter: IssueFilter, $first: Int!, $after: String) { issues(filter: $filter, first: $first, after: $after, orderBy: createdAt) { nodes { id number title description url createdAt updatedAt completedAt canceledAt state { id name type } labels(first: 50) { nodes { id name } } } pageInfo { hasNextPage endCursor } } }";
const INVENTORY_QUERY = "query($filter: IssueFilter, $first: Int!, $after: String, $includeArchived: Boolean) { issues(filter: $filter, first: $first, after: $after, includeArchived: $includeArchived, orderBy: createdAt) { nodes { id number title description url createdAt updatedAt completedAt canceledAt state { id name type } creator { displayName name email } assignee { displayName name email } projectMilestone { id name } labels(first: 100) { nodes { id name } } comments(first: 100) { nodes { body createdAt url user { displayName name email } } pageInfo { hasNextPage } } attachments(first: 50) { nodes { sourceType url metadata } } } pageInfo { hasNextPage endCursor } } }";
const UPDATED_QUERY = "query($filter: IssueFilter, $first: Int!, $after: String) { issues(filter: $filter, first: $first, after: $after, orderBy: updatedAt) { nodes { number url createdAt title creator { displayName name email } labels(first: 50) { nodes { name } } } pageInfo { hasNextPage endCursor } } }";
const VIEW_QUERY = "query($id: String!) { issue(id: $id) { id number title description url createdAt updatedAt completedAt canceledAt state { id name type } projectMilestone { id name } labels(first: 50) { nodes { id name } } } }";
const READ_QUERY = "query($id: String!) { issue(id: $id) { id number title description url createdAt state { id name type } creator { displayName name email admin } team { id key } labels(first: 50) { nodes { id name } } history(first: 100) { pageInfo { hasNextPage } nodes { updatedDescription actorId actor { email admin } actors { email admin } descriptionUpdatedBy { email admin } } } } }";
const CLOSING_QUERY = "query($id: String!) { issue(id: $id) { state { id name type } labels(first: 100) { nodes { id name } } attachments(first: 50) { nodes { sourceType url metadata } } } }";
const ISSUE_QUERY = "query($id: String!) { issue(id: $id) { state { id name type } title description createdAt updatedAt labels(first: 100) { nodes { id name } } attachments(first: 50) { nodes { sourceType url metadata } } } }";
const ID_QUERY = "query($id: String!) { issue(id: $id) { id } }";
const LAST_COMMENT_QUERY = "query($id: String!) { issue(id: $id) { comments(first: 1) { nodes { body } } } }";
const COMMENTS_QUERY = "query($id: String!, $after: String) { issue(id: $id) { comments(first: 100, after: $after) { nodes { body createdAt editedAt url user { displayName name email admin } } pageInfo { hasNextPage endCursor } } } }";
const HISTORY_QUERY = "query($id: String!, $after: String) { issue(id: $id) { history(first: 100, after: $after) { nodes { createdAt actor { displayName name email } fromState { type } toState { type name } toAssignee { displayName name email } addedLabels { name } removedLabels { name } } pageInfo { hasNextPage endCursor } } } }";
const BLOCKERS_QUERY = "query($id: String!) { issue(id: $id) { id inverseRelations(first: 100) { nodes { id type issue { id number state { type } team { key } } } } } }";
const BLOCKING_QUERY = "query($id: String!) { issue(id: $id) { id relations(first: 100) { nodes { id type relatedIssue { id number state { type } team { key } } } } } }";
const TEAM_QUERY = "query($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { id key states { nodes { id name type } } labels(first: 100) { nodes { id name } pageInfo { hasNextPage endCursor } } } } issueLabels(filter: { team: { null: true } }, first: 100) { nodes { id name } pageInfo { hasNextPage endCursor } } }";
const TEAM_LABELS_QUERY = "query($teamId: String!, $after: String) { team(id: $teamId) { labels(first: 100, after: $after) { nodes { id name } pageInfo { hasNextPage endCursor } } } }";
const WORKSPACE_LABELS_QUERY = "query($after: String) { issueLabels(filter: { team: { null: true } }, first: 100, after: $after) { nodes { id name } pageInfo { hasNextPage endCursor } } }";
const MILESTONES_QUERY = "query($key: String!) { projectMilestones(filter: { project: { accessibleTeams: { some: { key: { eq: $key } } } } }, first: 100) { nodes { id name } } }";
const ISSUE_LABELS_QUERY = "query($id: String!) { issue(id: $id) { id labels(first: 100) { nodes { id name } } } }";
const CREATE_ISSUE = "mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id url } } }";
const UPDATE_ISSUE = "mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success issue { id } } }";
const ADD_LABEL = "mutation($id: String!, $labelId: String!) { issueAddLabel(id: $id, labelId: $labelId) { success } }";
const REMOVE_LABEL = "mutation($id: String!, $labelId: String!) { issueRemoveLabel(id: $id, labelId: $labelId) { success } }";
const CREATE_LABEL = "mutation($input: IssueLabelCreateInput!) { issueLabelCreate(input: $input) { success issueLabel { id name } } }";
const UPDATE_LABEL = "mutation($id: String!, $input: IssueLabelUpdateInput!) { issueLabelUpdate(id: $id, input: $input) { success issueLabel { id name } } }";
const CREATE_COMMENT = "mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { id url } } }";
const CREATE_RELATION = "mutation($input: IssueRelationCreateInput!) { issueRelationCreate(input: $input) { success issueRelation { id } } }";
const DELETE_RELATION = "mutation($id: String!) { issueRelationDelete(id: $id) { success } }";
const linearIssues = (run = httpRunner()) => {
  const gql = (query, variables, opts = {}) => {
    const { data: res } = json(run, "POST", endpoint(), {
      headers: authHeaders(),
      body: variables ? { query, variables } : { query }
    });
    if (res.errors?.length) {
      if (opts.allowMissing && isMissing(res.errors)) return null;
      if (opts.partial && res.data) return res.data;
      throw new Error(`Linear GraphQL: ${res.errors.map((e) => e.message ?? "unknown error").join("; ")}`);
    }
    if (!res.data) throw new Error("Linear GraphQL: empty data");
    return res.data;
  };
  const teamInfo = (repo) => {
    const data = gql(TEAM_QUERY, { key: repo });
    const team = data?.teams.nodes[0];
    if (!team) throw httpError(404, `Linear team ${repo} not found`);
    const labels = [...team.labels.nodes];
    let teamAfter = team.labels.pageInfo?.hasNextPage ? team.labels.pageInfo.endCursor ?? void 0 : void 0;
    while (teamAfter) {
      const more = gql(TEAM_LABELS_QUERY, { teamId: team.id, after: teamAfter });
      const page = more?.team?.labels;
      if (!page?.nodes.length) break;
      labels.push(...page.nodes);
      teamAfter = page.pageInfo?.hasNextPage && page.pageInfo.endCursor && page.pageInfo.endCursor !== teamAfter ? page.pageInfo.endCursor : void 0;
    }
    labels.push(...data?.issueLabels?.nodes ?? []);
    let wsAfter = data?.issueLabels?.pageInfo?.hasNextPage ? data.issueLabels.pageInfo.endCursor ?? void 0 : void 0;
    while (wsAfter) {
      const more = gql(WORKSPACE_LABELS_QUERY, { after: wsAfter });
      const page = more?.issueLabels;
      if (!page?.nodes.length) break;
      labels.push(...page.nodes);
      wsAfter = page.pageInfo?.hasNextPage && page.pageInfo.endCursor && page.pageInfo.endCursor !== wsAfter ? page.pageInfo.endCursor : void 0;
    }
    return { id: team.id, states: team.states.nodes, labels };
  };
  const ensureLabels = (repo, names, createMissing) => {
    if (!names.length) return [];
    const team = teamInfo(repo);
    const byLower = new Map(team.labels.map((l) => [l.name.toLowerCase(), l.id]));
    const ids = [];
    for (const name of names) {
      const existing = byLower.get(name.toLowerCase());
      if (existing) {
        ids.push(existing);
        continue;
      }
      if (!createMissing) continue;
      const created = gql(CREATE_LABEL, { input: { teamId: team.id, name } });
      const createdId = created?.issueLabelCreate.issueLabel.id;
      if (!createdId) throw new Error(`Linear: failed to create label ${name}`);
      byLower.set(name.toLowerCase(), createdId);
      ids.push(createdId);
    }
    return ids;
  };
  const readHistory = (repo, n) => {
    const all = [];
    let after;
    for (; ; ) {
      const data = gql(
        HISTORY_QUERY,
        after ? { id: issueKey(repo, n), after } : { id: issueKey(repo, n) }
      );
      if (!data?.issue) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      all.push(...data.issue.history.nodes);
      const page = data.issue.history.pageInfo;
      if (!page?.hasNextPage || !page.endCursor) break;
      after = page.endCursor;
    }
    return historyEvents(all);
  };
  const issues = {
    list: (repo, { state, label, search, limit }) => {
      const filter = { team: { key: { eq: repo } } };
      if (state === "open") filter["state"] = { type: { nin: ["completed", "canceled"] } };
      else if (state === "closed") filter["state"] = { type: { in: ["completed", "canceled"] } };
      if (label !== void 0) filter["labels"] = { some: { name: { eqIgnoreCase: label } } };
      if (search !== void 0) {
        const parsed = parseSearch(search);
        if (parsed.text) {
          if (parsed.inTitle && !parsed.inBody) filter["title"] = { containsIgnoreCase: parsed.text };
          else if (parsed.inBody && !parsed.inTitle) filter["description"] = { containsIgnoreCase: parsed.text };
          else filter["or"] = [{ title: { containsIgnoreCase: parsed.text } }, { description: { containsIgnoreCase: parsed.text } }];
        }
        if (parsed.authorMe) filter["creator"] = { isMe: { eq: true } };
        else if (parsed.author) filter["creator"] = { or: [{ displayName: { eqIgnoreCase: parsed.author } }, { email: { eqIgnoreCase: parsed.author } }] };
      }
      const out = [];
      let after;
      while (out.length < limit) {
        const pageSize = Math.min(100, limit - out.length);
        const data = gql(
          LIST_QUERY,
          after ? { filter, first: pageSize, after } : { filter, first: pageSize }
        );
        const nodes = data?.issues.nodes ?? [];
        for (const i of nodes) {
          out.push({
            number: i.number,
            title: i.title,
            state: stateOf(i.state.type),
            body: i.description ?? "",
            url: i.url,
            labels: (i.labels?.nodes ?? []).map((l) => ({ name: l.name })),
            createdAt: i.createdAt,
            updatedAt: i.updatedAt,
            closedAt: i.completedAt ?? i.canceledAt ?? null
          });
        }
        const page = data?.issues.pageInfo;
        if (!page?.hasNextPage || !page.endCursor || !nodes.length) break;
        after = page.endCursor;
      }
      return out.slice(0, limit);
    },
    inventory: (repo, state) => {
      const filter = { team: { key: { eq: repo } } };
      if (state === "open") filter["state"] = { type: { nin: ["completed", "canceled"] } };
      else if (state === "closed") filter["state"] = { type: { in: ["completed", "canceled"] } };
      const issues2 = [];
      const failures = [];
      let after;
      let complete = false;
      for (; ; ) {
        const at = `page after ${after ?? "start"}`;
        let data;
        try {
          data = gql(
            INVENTORY_QUERY,
            after ? { filter, first: 50, after, includeArchived: state !== "open" } : { filter, first: 50, includeArchived: state !== "open" }
          );
        } catch (e) {
          failures.push({ at, error: firstErrorLine(e) });
          break;
        }
        const nodes = data?.issues.nodes ?? [];
        for (const i of nodes) {
          const commentNodes = i.comments?.nodes ?? [];
          if (i.comments?.pageInfo?.hasNextPage) {
            failures.push({ at: `issue ${i.number}`, error: `first ${commentNodes.length} comments fetched (more exist)` });
          }
          const closedBy = (i.attachments?.nodes ?? []).map(closingPr).filter((pr) => pr !== null);
          const assigneeLogin = userLogin(i.assignee);
          issues2.push({
            number: i.number,
            title: i.title,
            body: i.description ?? "",
            state: stateOf(i.state.type),
            stateReason: reasonOf(i.state),
            url: i.url,
            createdAt: i.createdAt,
            updatedAt: i.updatedAt,
            closedAt: i.completedAt ?? i.canceledAt ?? null,
            author: { login: userLogin(i.creator) },
            labels: { nodes: (i.labels?.nodes ?? []).map((l) => ({ name: l.name })) },
            milestone: i.projectMilestone ? { title: i.projectMilestone.name } : null,
            assignees: { nodes: assigneeLogin ? [{ login: assigneeLogin }] : [] },
            comments: {
              totalCount: commentNodes.length,
              nodes: commentNodes.map((c) => ({ author: { login: userLogin(c.user) }, body: c.body, createdAt: c.createdAt, url: c.url }))
            },
            closedByPullRequestsReferences: {
              nodes: closedBy.map((pr) => ({ number: pr.number, state: pr.state, mergedAt: null }))
            }
          });
        }
        const page = data?.issues.pageInfo;
        if (!page?.hasNextPage) {
          complete = true;
          break;
        }
        if (!page.endCursor || page.endCursor === after) {
          failures.push({ at, error: "a next page without a new cursor" });
          break;
        }
        after = page.endCursor;
      }
      return { viewerPermission: null, complete, issues: issues2, failures };
    },
    solved: (repo, numbers) => {
      const issues2 = /* @__PURE__ */ new Map();
      for (const n of numbers) {
        const data = gql(ISSUE_QUERY, { id: issueKey(repo, n) }, { allowMissing: true });
        if (data?.issue) {
          const closedBy = (data.issue.attachments?.nodes ?? []).map(solvedAttachment).filter((pr) => pr !== null);
          issues2.set(n, { title: data.issue.title, body: data.issue.description ?? "", closedBy });
        }
      }
      return { repo, issues: issues2 };
    },
    updatedSince: (repo, since, limit) => {
      const filter = { team: { key: { eq: repo } }, updatedAt: { gt: since } };
      const out = [];
      let after;
      while (out.length < limit) {
        const pageSize = Math.min(100, limit - out.length);
        const data = gql(
          UPDATED_QUERY,
          after ? { filter, first: pageSize, after } : { filter, first: pageSize }
        );
        const nodes = data?.issues.nodes ?? [];
        for (const i of nodes) {
          out.push({ number: i.number, url: i.url, title: i.title, user: { login: userLogin(i.creator) }, labels: (i.labels?.nodes ?? []).map((l) => l.name), createdAt: i.createdAt, pullRequest: false });
        }
        const page = data?.issues.pageInfo;
        if (!page?.hasNextPage || !page.endCursor || !nodes.length) break;
        after = page.endCursor;
      }
      return out.slice(0, limit);
    },
    view: (repo, n) => {
      const data = gql(VIEW_QUERY, { id: issueKey(repo, n) });
      const i = data?.issue;
      if (!i) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      return {
        state: stateOf(i.state.type),
        stateReason: reasonOf(i.state),
        title: i.title,
        body: i.description ?? "",
        labels: (i.labels?.nodes ?? []).map((l) => ({ name: l.name })),
        milestone: i.projectMilestone?.name ?? null,
        createdAt: i.createdAt,
        updatedAt: i.updatedAt
      };
    },
    read: (repo, n) => {
      const data = gql(READ_QUERY, { id: issueKey(repo, n) });
      const i = data?.issue;
      if (!i) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      return {
        author: userLogin(i.creator),
        association: associationOf(i.creator),
        editors: descriptionEditors(i.history),
        body: i.description ?? "",
        at: i.createdAt,
        url: i.url,
        number: i.number,
        title: i.title,
        state: stateOf(i.state.type),
        labels: (i.labels?.nodes ?? []).map((l) => ({ name: l.name })),
        repo: i.team?.key ?? repo,
        pullRequest: false
      };
    },
    closing: (repo, n) => {
      const data = gql(CLOSING_QUERY, { id: issueKey(repo, n) }, { allowMissing: true });
      const i = data?.issue;
      if (!i) return null;
      return {
        state: stateOf(i.state.type),
        labels: (i.labels?.nodes ?? []).map((l) => l.name),
        closedBy: (i.attachments?.nodes ?? []).map(closingPr).filter((pr) => pr !== null)
      };
    },
    issue: (repo, n) => {
      const data = gql(ISSUE_QUERY, { id: issueKey(repo, n) }, { allowMissing: true });
      const i = data?.issue;
      if (!i) return null;
      const prs = (i.attachments?.nodes ?? []).map(closingPr).filter((pr) => pr !== null && pr.state !== "CLOSED");
      return {
        state: stateOf(i.state.type),
        title: i.title,
        body: i.description ?? "",
        createdAt: i.createdAt,
        updatedAt: i.updatedAt,
        labels: (i.labels?.nodes ?? []).map((l) => l.name),
        closedBy: prs.slice(0, 50).map(({ state, isCrossRepository }) => ({ state, isCrossRepository }))
      };
    },
    labelled: (items) => {
      if (!items.length) return [];
      const body = items.map(
        ({ repo, number }, j) => `t${j}: issue(id: ${JSON.stringify(issueKey(repo, number))}) { labels(first: 50) { nodes { name } } history(first: 50) { nodes { createdAt actor { displayName name email } addedLabels { name updatedAt } } } }`
      ).join(" ");
      const data = gql(`query { ${body} }`, void 0, { partial: true });
      return items.map((_, j) => {
        const item = data?.[`t${j}`];
        if (!item) return null;
        const sorted = [...item.history?.nodes ?? []].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const added = sorted.flatMap(
          (h) => (h.addedLabels ?? []).map((l) => ({
            label: l.name,
            labelUpdatedAt: l.updatedAt ?? "9999-12-31T23:59:59.000Z",
            at: h.createdAt,
            actor: userLogin(h.actor)
          }))
        );
        return { labels: (item.labels?.nodes ?? []).map((l) => l.name), added: added.slice(-50) };
      });
    },
    id: (repo, n) => {
      const data = gql(ID_QUERY, { id: issueKey(repo, n) });
      if (!data?.issue?.id) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      return data.issue.id;
    },
    lastComment: (repo, n) => {
      const data = gql(LAST_COMMENT_QUERY, { id: issueKey(repo, n) });
      return data?.issue?.comments.nodes[0]?.body ?? "";
    },
    create: (repo, title, labels, body) => {
      const team = teamInfo(repo);
      const byLower = new Map(team.labels.map((l) => [l.name.toLowerCase(), l.id]));
      const labelIds = [];
      for (const name of labels) {
        const existing = byLower.get(name.toLowerCase());
        if (existing) labelIds.push(existing);
        else {
          const created = gql(CREATE_LABEL, { input: { teamId: team.id, name } });
          if (created?.issueLabelCreate.issueLabel.id) labelIds.push(created.issueLabelCreate.issueLabel.id);
        }
      }
      const res = gql(CREATE_ISSUE, {
        input: { teamId: team.id, title, description: body, ...labelIds.length ? { labelIds } : {} }
      });
      if (!res?.issueCreate.success || !res.issueCreate.issue.url) throw new Error("Linear: issueCreate failed");
      return res.issueCreate.issue.url;
    },
    edit: (repo, n, { title, body, addLabels = [], removeLabels = [], milestone }) => {
      const input = {};
      if (title !== void 0) input["title"] = title;
      if (body !== void 0) input["description"] = body;
      if (addLabels.length) input["addedLabelIds"] = ensureLabels(repo, addLabels, true);
      if (removeLabels.length) input["removedLabelIds"] = ensureLabels(repo, removeLabels, false);
      if (milestone === null) input["projectMilestoneId"] = null;
      else if (milestone !== void 0) {
        const data = gql(MILESTONES_QUERY, { key: repo });
        const found = data?.projectMilestones.nodes.find((m) => m.name === milestone);
        if (!found) throw httpError(404, `Linear milestone ${milestone} not found`);
        input["projectMilestoneId"] = found.id;
      }
      if (Object.keys(input).length) gql(UPDATE_ISSUE, { id: issueKey(repo, n), input });
    },
    close: (repo, n, { reason, duplicateOf, comment }) => {
      const key = issueKey(repo, n);
      if (comment !== void 0) gql(CREATE_COMMENT, { input: { issueId: key, body: comment } });
      if (duplicateOf !== void 0) {
        gql(CREATE_RELATION, { input: { issueId: key, relatedIssueId: issueKey(repo, duplicateOf), type: "duplicate" } });
      }
      const { states } = teamInfo(repo);
      const wantCanceled = duplicateOf !== void 0 || /^not[_ ]planned$/i.test(reason ?? "");
      const target = wantCanceled ? (duplicateOf !== void 0 ? states.find((s) => s.type === "canceled" && /duplicate/i.test(s.name)) : void 0) ?? states.find((s) => s.type === "canceled") : states.find((s) => s.type === "completed");
      if (!target) throw new Error(`Linear: team ${repo} has no ${wantCanceled ? "canceled" : "completed"} workflow state`);
      gql(UPDATE_ISSUE, { id: key, input: { stateId: target.id } });
    },
    reopen: (repo, n) => {
      const { states } = teamInfo(repo);
      const order = ["unstarted", "backlog", "triage", "started"];
      const target = order.map((t) => states.find((s) => s.type === t)).find(Boolean);
      if (!target) throw new Error(`Linear: team ${repo} has no open workflow state`);
      gql(UPDATE_ISSUE, { id: issueKey(repo, n), input: { stateId: target.id } });
    },
    canCloseAsDuplicate: () => true,
    addLabel: (repo, n, name) => {
      const [labelId] = ensureLabels(repo, [name], true);
      if (!labelId) throw new Error(`Linear: could not resolve label ${name}`);
      gql(ADD_LABEL, { id: issueKey(repo, n), labelId });
    },
    removeLabel: (repo, n, name) => {
      const data = gql(ISSUE_LABELS_QUERY, { id: issueKey(repo, n) });
      if (!data?.issue) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      const found = data.issue.labels.nodes.find((l) => l.name.toLowerCase() === name.toLowerCase());
      if (!found) throw httpError(404, `Label ${name} is not on ${issueKey(repo, n)}`);
      gql(REMOVE_LABEL, { id: data.issue.id, labelId: found.id });
    },
    createLabel: (repo, { name, description, color }, force = false) => {
      const team = teamInfo(repo);
      const existing = team.labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
      const hex = color === void 0 ? void 0 : color.startsWith("#") ? color : `#${color}`;
      if (existing) {
        if (!force) throw httpError(422, `Linear label ${name} already exists`);
        gql(UPDATE_LABEL, { id: existing.id, input: { name, description, ...hex === void 0 ? {} : { color: hex } } });
        return;
      }
      gql(CREATE_LABEL, { input: { teamId: team.id, name, description, ...hex === void 0 ? {} : { color: hex } } });
    },
    comments: (repo, n, _cached) => {
      const all = [];
      let after;
      for (; ; ) {
        const data = gql(
          COMMENTS_QUERY,
          after ? { id: issueKey(repo, n), after } : { id: issueKey(repo, n) }
        );
        if (!data?.issue) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
        all.push(...data.issue.comments.nodes);
        const page = data.issue.comments.pageInfo;
        if (!page?.hasNextPage || !page.endCursor) break;
        after = page.endCursor;
      }
      return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((c) => ({ author: userLogin(c.user), association: associationOf(c.user), editors: c.editedAt ? [UNKNOWN_EDITOR] : [], body: c.body, at: c.createdAt, url: c.url }));
    },
    comment: (repo, n, body) => {
      const res = gql(CREATE_COMMENT, { input: { issueId: issueKey(repo, n), body } });
      if (!res?.commentCreate.success || !res.commentCreate.comment.url) throw new Error("Linear: commentCreate failed");
      return res.commentCreate.comment.url;
    },
    login: () => named(gql("query { viewer { email } }")?.viewer.email, "Linear"),
    // An admin is ADMIN, a guest READ, a member of the team WRITE; a workspace member outside the team is READ.
    viewerPermission: (repo) => {
      const v = gql("query { viewer { admin guest teams(first: 250) { nodes { key } } } }")?.viewer;
      return v?.admin ? "ADMIN" : v && !v.guest && v.teams.nodes.some((t) => t.key.toLowerCase() === repo.toLowerCase()) ? "WRITE" : v ? "READ" : "";
    },
    questionRead: (repo, n, label) => questionReadOf(issues)(repo, n, label),
    // issue.matched by the trigger's IssueFilter as JSON, within the team's open issues.
    triggerEvents: (...ask) => trackerEvents(() => issues, "Linear", (repo, query) => {
      let wanted;
      try {
        wanted = JSON.parse(query);
      } catch {
        throw new Error(`issue.matched: the Linear query is no IssueFilter as JSON: ${query}`);
      }
      if (wanted === null || typeof wanted !== "object" || Array.isArray(wanted)) throw new Error(`issue.matched: the Linear query is no IssueFilter object: ${query}`);
      const filter = { and: [wanted, { team: { key: { eq: repo } } }, { state: { type: { nin: ["completed", "canceled"] } } }] };
      return (gql(LIST_QUERY, { filter, first: 100 })?.issues.nodes ?? []).map((i) => issueMatch(`issue:${i.number}`, i.updatedAt, i.number, i.title, i.url));
    })(...ask),
    events: (repo, n, _cached) => readHistory(repo, n),
    timeline: (repo, n) => readHistory(repo, n),
    labelNames: (repo) => teamInfo(repo).labels.map((l) => l.name),
    // An issue's own relations of type blocks name the issues it blocks; its inverse relations, those that block it.
    blocking: (repo, n) => {
      const data = gql(BLOCKING_QUERY, { id: issueKey(repo, n) });
      if (!data?.issue) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      return data.issue.relations.nodes.filter((r) => r.type === "blocks").map((r) => ({ repo: r.relatedIssue.team.key, number: r.relatedIssue.number, state: stateOf(r.relatedIssue.state.type) }));
    },
    blockers: (repo, n, _cached) => {
      const data = gql(BLOCKERS_QUERY, { id: issueKey(repo, n) });
      if (!data?.issue) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      return data.issue.inverseRelations.nodes.filter((r) => r.type === "blocks").map((r) => ({ repo: r.issue.team.key, number: r.issue.number, state: stateOf(r.issue.state.type) }));
    },
    addBlocker: (repo, n, id) => {
      gql(CREATE_RELATION, { input: { issueId: id, relatedIssueId: issueKey(repo, n), type: "blocks" } });
    },
    removeBlocker: (repo, n, id) => {
      const data = gql(BLOCKERS_QUERY, { id: issueKey(repo, n) });
      if (!data?.issue) throw httpError(404, `Linear issue ${issueKey(repo, n)} not found`);
      const found = data.issue.inverseRelations.nodes.find((r) => r.type === "blocks" && r.issue.id === id);
      if (!found) throw httpError(404, `Blocker ${id} is not on ${issueKey(repo, n)}`);
      gql(DELETE_RELATION, { id: found.id });
    }
  };
  return issues;
};
export {
  linearIssues
};

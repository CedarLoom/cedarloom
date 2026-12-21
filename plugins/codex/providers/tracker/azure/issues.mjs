import { issueMatch, trackerEvents } from "../issue-events.mjs";
import { azureViewer } from "./viewer.mjs";
import { UNKNOWN_EDITOR } from "../contract.mjs";
import { conditionalGet, firstErrorLine, httpError, httpRunner, isNotFound, json, parseSearch } from "../http.mjs";
const API_VERSION = "7.1";
const COMMENTS_API_VERSION = "7.1-preview.4";
const PATCH_TYPE = "application/json-patch+json";
const PREDECESSOR_REL = "System.LinkTypes.Dependency-Reverse";
const SUCCESSOR_REL = "System.LinkTypes.Dependency-Forward";
const DUPLICATE_REL = "System.LinkTypes.Duplicate-Reverse";
const PR_ARTIFACT_PREFIX = "vstfs:///Git/PullRequestId/";
const DEFAULT_CLOSED_NAMES = ["Closed", "Done", "Resolved", "Completed", "Removed"];
const CLOSED_STATES = new Set(DEFAULT_CLOSED_NAMES.map((s) => s.toLowerCase()));
const stateOf = (state, closed = CLOSED_STATES) => closed.has((state ?? "").toLowerCase()) ? "CLOSED" : "OPEN";
const identityLogin = (id) => id?.uniqueName || id?.id || null;
const parseTags = (raw) => (raw ?? "").split(";").map((t) => t.trim()).filter(Boolean);
const formatTags = (tags) => tags.join("; ");
const escapeWiql = (value) => value.replace(/'/g, "''");
function targetOf(repo) {
  const parts = repo.split("/").filter(Boolean);
  const envRaw = process.env["AZURE_DEVOPS_ORG_URL"]?.trim().replace(/\/+$/, "");
  const envUrl = envRaw ? /^https?:\/\//i.test(envRaw) ? envRaw : `https://${envRaw}` : void 0;
  if (envUrl) {
    const parsed = new URL(envUrl);
    const segs = parsed.pathname.split("/").filter(Boolean);
    if (parts.length >= 3 && segs.length === 0) {
      return { base: `${envUrl}/${encodeURIComponent(parts[0])}`, project: parts[1], gitRepo: parts[2] };
    }
    if (parts.length >= 3) {
      return { base: envUrl, project: parts[1], gitRepo: parts[2] };
    }
    if (parts.length === 2) {
      return segs.length === 0 ? { base: `${envUrl}/${encodeURIComponent(parts[0])}`, project: parts[1], gitRepo: parts[1] } : { base: envUrl, project: parts[0], gitRepo: parts[1] };
    }
    return { base: envUrl, project: parts[0] ?? repo, gitRepo: parts[0] ?? repo };
  }
  const [org = "", project = "", gitRepo = project] = parts;
  return { base: `https://dev.azure.com/${encodeURIComponent(org)}`, project, gitRepo };
}
function workItemIdFromUrl(url) {
  const m = /\/workitems\/(\d+)(?:[/?#]|$)/i.exec(url);
  return m?.[1] ? Number(m[1]) : null;
}
function prArtifactParts(url) {
  if (!url.startsWith(PR_ARTIFACT_PREFIX)) return null;
  const decoded = decodeURIComponent(url.slice(PR_ARTIFACT_PREFIX.length));
  const [projectId, repoId, prRaw] = decoded.split("/");
  const prId = Number(prRaw);
  if (!projectId || !repoId || !Number.isSafeInteger(prId) || prId < 1) return null;
  return { projectId, repoId, prId };
}
function repoForProject(currentRepo, teamProject) {
  if (!teamProject) return currentRepo;
  const parts = currentRepo.split("/").filter(Boolean);
  const envRaw = process.env["AZURE_DEVOPS_ORG_URL"]?.trim().replace(/\/+$/, "");
  const envUrl = envRaw ? /^https?:\/\//i.test(envRaw) ? envRaw : `https://${envRaw}` : void 0;
  const hasOrgInEnv = envUrl ? new URL(envUrl).pathname.split("/").filter(Boolean).length > 0 : false;
  if (parts.length >= 3) return `${parts[0]}/${teamProject}/${parts[2]}`;
  if (parts.length === 2) return hasOrgInEnv ? `${teamProject}/${parts[1]}` : `${parts[0]}/${teamProject}`;
  return teamProject;
}
function prBaseRepo(currentRepo, pr) {
  const projName = pr.repository?.project?.name;
  const repoName = pr.repository?.name;
  if (!projName || !repoName) return null;
  const parts = currentRepo.split("/").filter(Boolean);
  const envRaw = process.env["AZURE_DEVOPS_ORG_URL"]?.trim().replace(/\/+$/, "");
  const envUrl = envRaw ? /^https?:\/\//i.test(envRaw) ? envRaw : `https://${envRaw}` : void 0;
  const hasOrgInEnv = envUrl ? new URL(envUrl).pathname.split("/").filter(Boolean).length > 0 : false;
  if (parts.length >= 3 && !hasOrgInEnv) return `${parts[0]}/${projName}/${repoName}`;
  if (parts.length >= 3) return `${parts[0]}/${projName}/${repoName}`;
  return `${projName}/${repoName}`;
}
function isConflict(error) {
  const e = error;
  return e.status === 412 || /\bHTTP 412\b/.test(String(e.stderr ?? e.message ?? ""));
}
function updatesToEvents(updates, closed = CLOSED_STATES) {
  const out = [];
  for (const u of updates) {
    const at = u.fields?.["System.ChangedDate"]?.newValue ?? u.revisedDate ?? "";
    const actor = identityLogin(u.revisedBy);
    const tags = u.fields?.["System.Tags"];
    if (tags) {
      const before = new Set(parseTags(tags.oldValue));
      const after = new Set(parseTags(tags.newValue));
      for (const t of after) if (!before.has(t)) out.push({ event: "labeled", label: t, actor, at });
      for (const t of before) if (!after.has(t)) out.push({ event: "unlabeled", label: t, actor, at });
    }
    const assignee = identityLogin(u.fields?.["System.AssignedTo"]?.newValue);
    if (assignee !== null) out.push({ event: "assigned", label: null, actor, at, to: assignee });
    const st = u.fields?.["System.State"];
    if (st?.oldValue && st.newValue && st.oldValue !== st.newValue) out.push({ event: "moved", label: null, actor, at, to: st.newValue });
    if (st) {
      const fromClosed = closed.has((st.oldValue ?? "").toLowerCase());
      const toClosed = closed.has((st.newValue ?? "").toLowerCase());
      if (!fromClosed && toClosed) out.push({ event: "closed", label: null, actor, at });
      else if (fromClosed && !toClosed && st.oldValue) out.push({ event: "reopened", label: null, actor, at });
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}
const etagCache = /* @__PURE__ */ new Map();
const azureIssues = (run = httpRunner()) => {
  const authHeaders = () => {
    const pat = process.env["AZURE_DEVOPS_EXT_PAT"];
    return pat ? { Authorization: `Basic ${Buffer.from(`:${pat}`).toString("base64")}` } : {};
  };
  const descriptionEditors = (base, project, n) => {
    const page = 200;
    const { value } = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}/revisions?$top=${page}&api-version=${API_VERSION}`);
    if (value.length >= page) return [UNKNOWN_EDITOR];
    const sorted = value.toSorted((a, b) => (a.rev ?? 0) - (b.rev ?? 0));
    return sorted.slice(1).flatMap((r, i) => (r.fields["System.Description"] ?? "") === (sorted[i]?.fields["System.Description"] ?? "") ? [] : [r.fields["System.ChangedBy"] ? { author: identityLogin(r.fields["System.ChangedBy"]), association: "NONE" } : UNKNOWN_EDITOR]);
  };
  const getJson = (url, cached = false, cacheable) => {
    const headers = authHeaders();
    if (cached) {
      const res = conditionalGet(run, url, { Accept: "application/json", ...headers }, etagCache, cacheable ? (r) => cacheable(JSON.parse(r.body)) : void 0);
      return JSON.parse(res.body);
    }
    return json(run, "GET", url, { headers }).data;
  };
  const patchItem = (base, project, n, ops) => json(run, "PATCH", `${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?api-version=${API_VERSION}`, {
    headers: { ...authHeaders(), "Content-Type": PATCH_TYPE },
    body: ops
  }).data;
  const patchWithRev = (base, project, n, expandRelations, build) => {
    const expand = expandRelations ? "$expand=relations&" : "";
    for (let attempt = 0; attempt < 3; attempt++) {
      const wi = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?${expand}api-version=${API_VERSION}`);
      const ops = build(wi);
      if (!ops || !ops.length) return;
      const guarded = wi.rev !== void 0 ? [{ op: "test", path: "/rev", value: wi.rev }, ...ops] : ops;
      try {
        patchItem(base, project, n, guarded);
        return;
      } catch (e) {
        if (wi.rev !== void 0 && isConflict(e) && attempt < 2) continue;
        throw e;
      }
    }
  };
  const stateCache = /* @__PURE__ */ new Map();
  const workItemStates = (base, project, workItemType = "Issue") => {
    const key = `${base}\0${project}\0${workItemType}`;
    const cached = stateCache.get(key);
    if (cached !== void 0) return cached;
    try {
      const { value = [] } = getJson(
        `${base}/${encodeURIComponent(project)}/_apis/wit/workitemtypes/${encodeURIComponent(workItemType)}/states?api-version=${API_VERSION}`
      );
      stateCache.set(key, value);
      return value;
    } catch (e) {
      if (isNotFound(e)) {
        stateCache.set(key, []);
        return [];
      }
      throw e;
    }
  };
  const closedSetFor = (base, project, workItemType = "Issue") => {
    const states = workItemStates(base, project, workItemType);
    const closed = states.filter((s) => s.category === "Completed" || s.category === "Removed" || CLOSED_STATES.has(s.name.toLowerCase())).map((s) => s.name);
    const names = closed.length ? closed : DEFAULT_CLOSED_NAMES;
    return { names, lower: new Set(names.map((n) => n.toLowerCase())) };
  };
  const resolveWorkflowState = (base, project, workItemType, wantClosed, reason) => {
    const states = workItemStates(base, project, workItemType);
    if (wantClosed) {
      const wantRemoved = /^not[_ ]planned$/i.test(reason ?? "");
      const pick2 = (wantRemoved ? states.find((s) => s.category === "Removed") : void 0) ?? states.find((s) => s.category === "Completed") ?? states.find((s) => CLOSED_STATES.has(s.name.toLowerCase()));
      if (!pick2) throw new Error(`Azure DevOps: no closing state found for work item type ${workItemType}`);
      return pick2.name;
    }
    const pick = states.find((s) => s.category === "InProgress") ?? states.find((s) => s.category === "Proposed") ?? states.find((s) => s.category !== "Completed" && s.category !== "Removed" && !CLOSED_STATES.has(s.name.toLowerCase()));
    if (!pick) throw new Error(`Azure DevOps: no open state found for work item type ${workItemType}`);
    return pick.name;
  };
  const batchRead = (base, project, ids, fields) => {
    if (!ids.length) return [];
    const byId = /* @__PURE__ */ new Map();
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const { data } = json(run, "POST", `${base}/${encodeURIComponent(project)}/_apis/wit/workitemsbatch?api-version=${API_VERSION}`, {
        headers: authHeaders(),
        body: { ids: chunk, fields }
      });
      for (const wi of data.value) byId.set(wi.id, wi);
    }
    return ids.flatMap((id) => {
      const found = byId.get(id);
      return found ? [found] : [];
    });
  };
  const wiqlIds = (base, project, query, limit) => {
    const { data } = json(
      run,
      "POST",
      `${base}/${encodeURIComponent(project)}/_apis/wit/wiql?api-version=${API_VERSION}&timePrecision=true&$top=${limit}`,
      { headers: authHeaders(), body: { query } }
    );
    return (data.workItems ?? []).map((w) => w.id).slice(0, limit);
  };
  const closingPrs = (base, relations) => {
    const out = [];
    for (const rel of relations ?? []) {
      if (rel.rel !== "ArtifactLink") continue;
      const parts = prArtifactParts(rel.url);
      if (!parts) continue;
      const pr = getJson(`${base}/${encodeURIComponent(parts.projectId)}/_apis/git/repositories/${encodeURIComponent(parts.repoId)}/pullrequests/${parts.prId}?api-version=${API_VERSION}`);
      const status = pr.status.toLowerCase();
      out.push({
        number: pr.pullRequestId,
        state: status === "completed" ? "MERGED" : status === "abandoned" ? "CLOSED" : "OPEN",
        headRefName: (pr.sourceRefName ?? "").replace(/^refs\/heads\//, ""),
        headRefOid: pr.lastMergeSourceCommit?.commitId ?? "",
        isCrossRepository: Boolean(pr.forkSource)
      });
    }
    return out;
  };
  const htmlUrl = (base, project, wi) => wi["_links"]?.html?.href ?? `${base}/${encodeURIComponent(project)}/_workitems/edit/${wi.id}`;
  const readUpdates = (repo, n, cached) => {
    const { base, project } = targetOf(repo);
    const all = [];
    let page;
    do {
      page = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}/updates?$top=200&$skip=${all.length}&api-version=${API_VERSION}`, cached).value ?? [];
      all.push(...page);
    } while (page.length === 200 && all.length < 1e4);
    return updatesToEvents(all, closedSetFor(base, project).lower);
  };
  const linked = (repo, n, rel, cached) => {
    const { base, project } = targetOf(repo);
    const wi = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?$expand=relations&api-version=${API_VERSION}`, cached);
    const ids = (wi.relations ?? []).filter((r) => r.rel === rel).map((r) => workItemIdFromUrl(r.url)).filter((id) => id !== null);
    return batchRead(base, project, ids, ["System.State", "System.TeamProject", "System.WorkItemType"]).map((b) => {
      const bProject = b.fields["System.TeamProject"] ?? project;
      return {
        repo: repoForProject(repo, b.fields["System.TeamProject"]),
        number: b.id,
        state: stateOf(b.fields["System.State"], closedSetFor(base, bProject, b.fields["System.WorkItemType"] ?? "Issue").lower)
      };
    });
  };
  const issues = {
    list: (repo, { state, label, search, limit }) => {
      const { base, project } = targetOf(repo);
      const { names: closedNames, lower: closedLower } = closedSetFor(base, project);
      const inList = closedNames.map((s) => `'${escapeWiql(s)}'`).join(", ");
      const clauses = [`[System.TeamProject] = '${escapeWiql(project)}'`];
      if (state === "open") clauses.push(`[System.State] NOT IN (${inList})`);
      else if (state === "closed") clauses.push(`[System.State] IN (${inList})`);
      if (label !== void 0) clauses.push(`[System.Tags] CONTAINS '${escapeWiql(label)}'`);
      if (search !== void 0) {
        const parsed = parseSearch(search);
        if (parsed.text) {
          const esc = escapeWiql(parsed.text);
          if (parsed.inTitle && !parsed.inBody) clauses.push(`[System.Title] CONTAINS '${esc}'`);
          else if (parsed.inBody && !parsed.inTitle) clauses.push(`[System.Description] CONTAINS '${esc}'`);
          else clauses.push(`([System.Title] CONTAINS '${esc}' OR [System.Description] CONTAINS '${esc}')`);
        }
        if (parsed.authorMe) clauses.push("[System.CreatedBy] = @Me");
        else if (parsed.author) clauses.push(`[System.CreatedBy] CONTAINS '${escapeWiql(parsed.author)}'`);
      }
      const query = `SELECT [System.Id] FROM WorkItems WHERE ${clauses.join(" AND ")} ORDER BY [System.CreatedDate] DESC`;
      const ids = wiqlIds(base, project, query, limit);
      const items = batchRead(base, project, ids, ["System.Title", "System.Description", "System.State", "System.WorkItemType", "System.Tags", "System.CreatedDate", "System.ChangedDate", "Microsoft.VSTS.Common.ClosedDate"]);
      return items.map((wi) => {
        const closed = wi.fields["System.WorkItemType"] ? closedSetFor(base, project, wi.fields["System.WorkItemType"]).lower : closedLower;
        return {
          number: wi.id,
          title: wi.fields["System.Title"] ?? "",
          state: stateOf(wi.fields["System.State"], closed),
          body: wi.fields["System.Description"] ?? "",
          url: htmlUrl(base, project, wi),
          labels: parseTags(wi.fields["System.Tags"]).map((name) => ({ name })),
          createdAt: wi.fields["System.CreatedDate"] ?? "",
          updatedAt: wi.fields["System.ChangedDate"] ?? "",
          closedAt: wi.fields["Microsoft.VSTS.Common.ClosedDate"] ?? null
        };
      });
    },
    inventory: (repo, state) => {
      const { base, project } = targetOf(repo);
      const { names: closedNames, lower: closedLower } = closedSetFor(base, project);
      const inList = closedNames.map((s) => `'${escapeWiql(s)}'`).join(", ");
      const clauses = [`[System.TeamProject] = '${escapeWiql(project)}'`];
      if (state === "open") clauses.push(`[System.State] NOT IN (${inList})`);
      else if (state === "closed") clauses.push(`[System.State] IN (${inList})`);
      const query = `SELECT [System.Id] FROM WorkItems WHERE ${clauses.join(" AND ")} ORDER BY [System.CreatedDate] ASC`;
      const issues2 = [];
      const failures = [];
      let ids;
      try {
        const { data } = json(
          run,
          "POST",
          `${base}/${encodeURIComponent(project)}/_apis/wit/wiql?api-version=${API_VERSION}&timePrecision=true`,
          { headers: authHeaders(), body: { query } }
        );
        ids = (data.workItems ?? []).map((w) => w.id);
      } catch (e) {
        failures.push({ at: "wiql", error: firstErrorLine(e) });
        return { viewerPermission: null, complete: false, issues: issues2, failures };
      }
      let complete = true;
      for (let i = 0; i < ids.length; i += 200) {
        const chunk = ids.slice(i, i + 200);
        let batch;
        try {
          const { data } = json(
            run,
            "POST",
            `${base}/${encodeURIComponent(project)}/_apis/wit/workitemsbatch?api-version=${API_VERSION}`,
            { headers: authHeaders(), body: { ids: chunk, $expand: "relations" } }
          );
          const byId = new Map(data.value.map((wi) => [wi.id, wi]));
          batch = chunk.flatMap((id) => {
            const found = byId.get(id);
            return found ? [found] : [];
          });
        } catch (e) {
          failures.push({ at: `batch ${i}`, error: firstErrorLine(e) });
          complete = false;
          break;
        }
        for (const wi of batch) {
          const closedSet = wi.fields["System.WorkItemType"] ? closedSetFor(base, project, wi.fields["System.WorkItemType"]).lower : closedLower;
          const closed = stateOf(wi.fields["System.State"], closedSet) === "CLOSED";
          const hasDup = (wi.relations ?? []).some((r) => r.rel === DUPLICATE_REL);
          const reason = wi.fields["System.Reason"] ?? "";
          const stateReason = !closed ? null : hasDup || /duplicate/i.test(reason) ? "DUPLICATE" : /cut|obsolete|won'?t|removed/i.test(reason) ? "NOT_PLANNED" : "COMPLETED";
          let commentNodes = [];
          let totalComments = 0;
          try {
            const all = [];
            let token;
            for (; ; ) {
              const q = `api-version=${COMMENTS_API_VERSION}${token ? `&continuationToken=${encodeURIComponent(token)}` : ""}`;
              const page = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${wi.id}/comments?${q}`);
              all.push(...page.comments ?? []);
              if (!page.continuationToken) break;
              token = page.continuationToken;
            }
            all.sort((a, b) => a.createdDate.localeCompare(b.createdDate));
            totalComments = all.length;
            if (all.length > 100) failures.push({ at: `issue ${wi.id}`, error: `100 of ${all.length} comments fetched` });
            commentNodes = all.slice(0, 100).map((c) => ({
              author: { login: identityLogin(c.createdBy) },
              body: c.text,
              createdAt: c.createdDate,
              url: c.url ?? `${base}/${encodeURIComponent(project)}/_workitems/edit/${wi.id}`
            }));
          } catch (e) {
            failures.push({ at: `issue ${wi.id}`, error: firstErrorLine(e) });
          }
          let closedBy = [];
          try {
            closedBy = [];
            for (const rel of wi.relations ?? []) {
              if (rel.rel !== "ArtifactLink") continue;
              const parts = prArtifactParts(rel.url);
              if (!parts) continue;
              const pr = getJson(`${base}/${encodeURIComponent(parts.projectId)}/_apis/git/repositories/${encodeURIComponent(parts.repoId)}/pullrequests/${parts.prId}?api-version=${API_VERSION}`);
              const status = pr.status.toLowerCase();
              closedBy.push({
                number: pr.pullRequestId,
                ...pr.url ? { url: pr.url } : {},
                state: status === "completed" ? "MERGED" : status === "abandoned" ? "CLOSED" : "OPEN",
                mergedAt: status === "completed" ? pr.closedDate ?? null : null
              });
            }
          } catch (e) {
            failures.push({ at: `issue ${wi.id}`, error: firstErrorLine(e) });
          }
          const assigneeLogin = identityLogin(wi.fields["System.AssignedTo"]);
          issues2.push({
            number: wi.id,
            title: wi.fields["System.Title"] ?? "",
            body: wi.fields["System.Description"] ?? "",
            state: closed ? "CLOSED" : "OPEN",
            stateReason,
            url: htmlUrl(base, project, wi),
            createdAt: wi.fields["System.CreatedDate"] ?? "",
            updatedAt: wi.fields["System.ChangedDate"] ?? "",
            closedAt: wi.fields["Microsoft.VSTS.Common.ClosedDate"] ?? null,
            author: { login: identityLogin(wi.fields["System.CreatedBy"]) },
            labels: { nodes: parseTags(wi.fields["System.Tags"]).map((name) => ({ name })) },
            milestone: wi.fields["System.IterationPath"] ? { title: wi.fields["System.IterationPath"] } : null,
            assignees: { nodes: assigneeLogin ? [{ login: assigneeLogin }] : [] },
            comments: { totalCount: totalComments, nodes: commentNodes },
            closedByPullRequestsReferences: { nodes: closedBy }
          });
        }
      }
      return { viewerPermission: null, complete, issues: issues2, failures };
    },
    solved: (repo, numbers) => {
      const { base, project } = targetOf(repo);
      const issues2 = /* @__PURE__ */ new Map();
      for (const n of numbers) {
        let wi;
        try {
          wi = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?$expand=relations&api-version=${API_VERSION}`);
        } catch (e) {
          if (isNotFound(e)) continue;
          throw e;
        }
        const closedBy = [];
        for (const rel of wi.relations ?? []) {
          if (rel.rel !== "ArtifactLink") continue;
          const parts = prArtifactParts(rel.url);
          if (!parts) continue;
          const prBase = `${base}/${encodeURIComponent(parts.projectId)}/_apis/git/repositories/${encodeURIComponent(parts.repoId)}/pullrequests/${parts.prId}`;
          const pr = getJson(`${prBase}?api-version=${API_VERSION}`);
          const iters = getJson(`${prBase}/iterations?api-version=${API_VERSION}`);
          const latestIter = iters.value?.at(-1)?.id;
          const changePage = latestIter !== void 0 ? getJson(`${prBase}/iterations/${latestIter}/changes?$top=100&api-version=${API_VERSION}`) : { changeEntries: [] };
          const changes = changePage.changeEntries ?? [];
          const merged = pr.status.toLowerCase() === "completed";
          closedBy.push({
            title: pr.title ?? "",
            merged,
            mergedAt: merged ? pr.closedDate ?? null : null,
            baseRefOid: pr.lastMergeTargetCommit?.commitId ?? "",
            mergeCommit: pr.lastMergeCommit?.commitId ?? null,
            baseRepository: prBaseRepo(repo, pr),
            changedFiles: changePage.nextTop ? changes.length + 1 : changes.length,
            files: changes.slice(0, 100).map((c) => ({
              path: (c.item?.path ?? "").replace(/^\/+/, ""),
              deleted: String(c.changeType ?? "").toLowerCase() === "delete"
            }))
          });
        }
        issues2.set(n, { title: wi.fields["System.Title"] ?? "", body: wi.fields["System.Description"] ?? "", closedBy });
      }
      return { repo, issues: issues2 };
    },
    updatedSince: (repo, since, limit) => {
      const { base, project } = targetOf(repo);
      const query = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '${escapeWiql(project)}' AND [System.ChangedDate] >= '${escapeWiql(since)}' ORDER BY [System.ChangedDate] DESC`;
      const ids = wiqlIds(base, project, query, limit);
      return batchRead(base, project, ids, ["System.Title", "System.CreatedBy", "System.Tags", "System.CreatedDate"]).map((wi) => ({
        number: wi.id,
        url: htmlUrl(base, project, wi),
        createdAt: wi.fields["System.CreatedDate"] ?? "",
        pullRequest: false,
        title: wi.fields["System.Title"] ?? "",
        user: { login: identityLogin(wi.fields["System.CreatedBy"]) },
        labels: parseTags(wi.fields["System.Tags"])
      }));
    },
    view: (repo, n) => {
      const { base, project } = targetOf(repo);
      const wi = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?$expand=relations&api-version=${API_VERSION}`);
      const closed = stateOf(wi.fields["System.State"], closedSetFor(base, project, wi.fields["System.WorkItemType"] ?? "Issue").lower) === "CLOSED";
      const hasDup = (wi.relations ?? []).some((r) => r.rel === DUPLICATE_REL);
      const reason = wi.fields["System.Reason"] ?? "";
      const stateReason = !closed ? null : hasDup || /duplicate/i.test(reason) ? "DUPLICATE" : /cut|obsolete|won'?t|removed/i.test(reason) ? "NOT_PLANNED" : "COMPLETED";
      return {
        state: closed ? "CLOSED" : "OPEN",
        stateReason,
        title: wi.fields["System.Title"] ?? "",
        body: wi.fields["System.Description"] ?? "",
        labels: parseTags(wi.fields["System.Tags"]).map((name) => ({ name })),
        milestone: wi.fields["System.IterationPath"] ?? null,
        createdAt: wi.fields["System.CreatedDate"] ?? "",
        updatedAt: wi.fields["System.ChangedDate"] ?? ""
      };
    },
    read: (repo, n) => {
      const { base, project } = targetOf(repo);
      const wi = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?api-version=${API_VERSION}`);
      const author = identityLogin(wi.fields["System.CreatedBy"]);
      return {
        author,
        association: "NONE",
        editors: descriptionEditors(base, project, n),
        body: wi.fields["System.Description"] ?? "",
        at: wi.fields["System.CreatedDate"] ?? "",
        url: htmlUrl(base, project, wi),
        number: wi.id,
        title: wi.fields["System.Title"] ?? "",
        state: stateOf(wi.fields["System.State"], closedSetFor(base, project, wi.fields["System.WorkItemType"] ?? "Issue").lower),
        labels: parseTags(wi.fields["System.Tags"]).map((name) => ({ name })),
        repo,
        pullRequest: false
      };
    },
    closing: (repo, n) => {
      const { base, project } = targetOf(repo);
      let wi;
      try {
        wi = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?$expand=relations&api-version=${API_VERSION}`);
      } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
      return { state: stateOf(wi.fields["System.State"], closedSetFor(base, project, wi.fields["System.WorkItemType"] ?? "Issue").lower), labels: parseTags(wi.fields["System.Tags"]), closedBy: closingPrs(base, wi.relations) };
    },
    issue: (repo, n) => {
      const { base, project } = targetOf(repo);
      let wi;
      try {
        wi = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?$expand=relations&api-version=${API_VERSION}`);
      } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
      const prs = closingPrs(base, wi.relations).filter((pr) => pr.state !== "CLOSED").slice(0, 50);
      return {
        state: stateOf(wi.fields["System.State"], closedSetFor(base, project, wi.fields["System.WorkItemType"] ?? "Issue").lower),
        title: wi.fields["System.Title"] ?? "",
        body: wi.fields["System.Description"] ?? "",
        createdAt: wi.fields["System.CreatedDate"] ?? "",
        updatedAt: wi.fields["System.ChangedDate"] ?? "",
        labels: parseTags(wi.fields["System.Tags"]),
        closedBy: prs.map(({ state, isCrossRepository }) => ({ state, isCrossRepository }))
      };
    },
    labelled: (items) => items.map(({ repo, number }) => {
      const { base, project } = targetOf(repo);
      let wi;
      try {
        wi = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${number}?api-version=${API_VERSION}`);
      } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
      const closed = closedSetFor(base, project, wi.fields["System.WorkItemType"] ?? "Issue").lower;
      const updates = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${number}/updates?api-version=${API_VERSION}`);
      const added = updatesToEvents(updates.value ?? [], closed).filter((e) => e.event === "labeled" && e.label !== null).slice(-50).map((e) => ({ label: e.label, labelUpdatedAt: e.at, at: e.at, actor: e.actor }));
      return { labels: parseTags(wi.fields["System.Tags"]), added };
    }),
    id: (repo, n) => {
      const { base, project } = targetOf(repo);
      const wi = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?api-version=${API_VERSION}`);
      return String(wi.id);
    },
    lastComment: (repo, n) => {
      const { base, project } = targetOf(repo);
      const data = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}/comments?order=desc&$top=1&api-version=${COMMENTS_API_VERSION}`);
      return (data.comments ?? [])[0]?.text ?? "";
    },
    create: (repo, title, labels, body) => {
      const { base, project } = targetOf(repo);
      const ops = [
        { op: "add", path: "/fields/System.Title", value: title },
        { op: "add", path: "/fields/System.Description", value: body }
      ];
      if (labels.length) ops.push({ op: "add", path: "/fields/System.Tags", value: formatTags(labels) });
      const { data } = json(run, "POST", `${base}/${encodeURIComponent(project)}/_apis/wit/workitems/$Issue?api-version=${API_VERSION}`, {
        headers: { ...authHeaders(), "Content-Type": PATCH_TYPE },
        body: ops
      });
      return htmlUrl(base, project, data);
    },
    edit: (repo, n, { title, body, addLabels = [], removeLabels = [], milestone }) => {
      const { base, project } = targetOf(repo);
      const staticOps = [];
      if (title !== void 0) staticOps.push({ op: "add", path: "/fields/System.Title", value: title });
      if (body !== void 0) staticOps.push({ op: "add", path: "/fields/System.Description", value: body });
      if (milestone !== void 0) staticOps.push(milestone === null ? { op: "remove", path: "/fields/System.IterationPath" } : { op: "add", path: "/fields/System.IterationPath", value: milestone });
      if (addLabels.length || removeLabels.length) {
        patchWithRev(base, project, n, false, (wi) => {
          const removeLower = new Set(removeLabels.map((l) => l.toLowerCase()));
          const next = parseTags(wi.fields["System.Tags"]).filter((t) => !removeLower.has(t.toLowerCase()));
          for (const l of addLabels) if (!next.some((t) => t.toLowerCase() === l.toLowerCase())) next.push(l);
          return [...staticOps, { op: "add", path: "/fields/System.Tags", value: formatTags(next) }];
        });
      } else if (staticOps.length) {
        patchItem(base, project, n, staticOps);
      }
    },
    close: (repo, n, { reason, duplicateOf, comment }) => {
      const { base, project } = targetOf(repo);
      const wi = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?api-version=${API_VERSION}`);
      const workItemType = wi.fields["System.WorkItemType"] ?? "Issue";
      const targetState = resolveWorkflowState(base, project, workItemType, true, reason);
      if (comment !== void 0) {
        json(run, "POST", `${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}/comments?api-version=${COMMENTS_API_VERSION}`, {
          headers: authHeaders(),
          body: { text: comment }
        });
      }
      const ops = [{ op: "add", path: "/fields/System.State", value: targetState }];
      if (duplicateOf !== void 0) {
        ops.push({ op: "add", path: "/relations/-", value: { rel: DUPLICATE_REL, url: `${base}/${encodeURIComponent(project)}/_apis/wit/workItems/${duplicateOf}` } });
      } else if (/^not[_ ]planned$/i.test(reason ?? "") && targetState.toLowerCase() !== "removed") {
        ops.push({ op: "add", path: "/fields/System.Reason", value: "Obsolete" });
      }
      patchItem(base, project, n, ops);
    },
    reopen: (repo, n) => {
      const { base, project } = targetOf(repo);
      const wi = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}?api-version=${API_VERSION}`);
      const workItemType = wi.fields["System.WorkItemType"] ?? "Issue";
      const targetState = resolveWorkflowState(base, project, workItemType, false);
      patchItem(base, project, n, [{ op: "add", path: "/fields/System.State", value: targetState }]);
    },
    canCloseAsDuplicate: () => true,
    addLabel: (repo, n, name) => {
      const { base, project } = targetOf(repo);
      patchWithRev(base, project, n, false, (wi) => {
        const tags = parseTags(wi.fields["System.Tags"]);
        if (!tags.some((t) => t.toLowerCase() === name.toLowerCase())) tags.push(name);
        return [{ op: "add", path: "/fields/System.Tags", value: formatTags(tags) }];
      });
    },
    removeLabel: (repo, n, name) => {
      const { base, project } = targetOf(repo);
      patchWithRev(base, project, n, false, (wi) => {
        const tags = parseTags(wi.fields["System.Tags"]);
        const next = tags.filter((t) => t.toLowerCase() !== name.toLowerCase());
        if (next.length === tags.length) throw httpError(404, `Tag ${name} is not on work item ${n}`);
        return [{ op: "add", path: "/fields/System.Tags", value: formatTags(next) }];
      });
    },
    // Azure Boards creates tags automatically when added to System.Tags.
    createLabel: () => {
    },
    comments: (repo, n, cached) => {
      const { base, project } = targetOf(repo);
      const all = [];
      let token;
      for (; ; ) {
        const q = `api-version=${COMMENTS_API_VERSION}${token ? `&continuationToken=${encodeURIComponent(token)}` : ""}`;
        const url = `${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}/comments?${q}`;
        const page = getJson(
          url,
          cached && token === void 0,
          (p) => !p.continuationToken
        );
        all.push(...page.comments ?? []);
        if (!page.continuationToken) break;
        token = page.continuationToken;
      }
      return all.sort((a, b) => a.createdDate.localeCompare(b.createdDate)).map((c) => {
        const author = identityLogin(c.createdBy);
        const edited = c.modifiedDate !== void 0 && c.modifiedDate !== c.createdDate;
        const editors = edited ? [c.modifiedBy ? { author: identityLogin(c.modifiedBy), association: "NONE" } : UNKNOWN_EDITOR] : [];
        return { author, association: "NONE", editors, body: c.text, at: c.createdDate, url: c.url ?? `${base}/${encodeURIComponent(project)}/_workitems/edit/${n}` };
      });
    },
    comment: (repo, n, body) => {
      const { base, project } = targetOf(repo);
      const { data } = json(run, "POST", `${base}/${encodeURIComponent(project)}/_apis/wit/workitems/${n}/comments?api-version=${COMMENTS_API_VERSION}`, {
        headers: authHeaders(),
        body: { text: body }
      });
      return data.url ?? `${base}/${encodeURIComponent(project)}/_workitems/edit/${n}`;
    },
    ...azureViewer(getJson, targetOf, identityLogin, () => issues),
    triggerEvents: (...ask) => trackerEvents(() => issues, "Azure DevOps", (repo, query) => {
      if (/\border\s+by\b/i.test(query)) throw new Error(`issue.matched: leave ORDER BY out of the WIQL: ${query}`);
      const { base, project } = targetOf(repo), closed = closedSetFor(base, project);
      return batchRead(base, project, wiqlIds(base, project, `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '${escapeWiql(project)}' AND [System.State] NOT IN (${closed.names.map((s) => `'${escapeWiql(s)}'`).join(", ")}) AND (${query}) ORDER BY [System.ChangedDate] DESC`, 100), ["System.Title", "System.TeamProject", "System.State", "System.ChangedDate"]).filter((wi) => wi.fields["System.TeamProject"]?.toLowerCase() === project.toLowerCase() && !closed.lower.has((wi.fields["System.State"] ?? "").toLowerCase())).map((wi) => issueMatch(`issue:${wi.id}`, wi.fields["System.ChangedDate"] ?? "", wi.id, wi.fields["System.Title"] ?? "", htmlUrl(base, project, wi)));
    })(...ask),
    events: (repo, n, cached) => readUpdates(repo, n, cached),
    timeline: (repo, n) => readUpdates(repo, n, false),
    // The project's tags: the docs give a bare list, one wrapped in value, and a list of such wrappers.
    labelNames: (repo) => {
      const { base, project } = targetOf(repo);
      const read = getJson(`${base}/${encodeURIComponent(project)}/_apis/wit/tags?api-version=${API_VERSION}`);
      return (Array.isArray(read) ? read : [read]).flatMap((t) => "name" in t ? [t.name] : (t.value ?? []).map((v) => v.name));
    },
    blockers: (repo, n, cached) => linked(repo, n, PREDECESSOR_REL, cached),
    blocking: (repo, n) => linked(repo, n, SUCCESSOR_REL, false),
    addBlocker: (repo, n, id) => {
      const { base, project } = targetOf(repo);
      const url = /^https?:\/\//i.test(id) ? id : `${base}/${encodeURIComponent(project)}/_apis/wit/workItems/${id}`;
      patchItem(base, project, n, [{ op: "add", path: "/relations/-", value: { rel: PREDECESSOR_REL, url } }]);
    },
    removeBlocker: (repo, n, id) => {
      const { base, project } = targetOf(repo);
      patchWithRev(base, project, n, true, (wi) => {
        const idx = (wi.relations ?? []).findIndex((r) => r.rel === PREDECESSOR_REL && (r.url === id || String(workItemIdFromUrl(r.url)) === id));
        if (idx < 0) throw httpError(404, `Blocker ${id} is not on work item ${n}`);
        return [{ op: "remove", path: `/relations/${idx}` }];
      });
    }
  };
  return issues;
};
export {
  azureIssues
};

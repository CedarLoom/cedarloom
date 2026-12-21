import { issueMatch, trackerEvents } from "../issue-events.mjs";
import { named, questionReadOf } from "../question-read.mjs";
import { UNKNOWN_EDITOR } from "../contract.mjs";
import { conditionalGet, firstErrorLine, httpError, httpRunner, isNotFound, json, parseSearch } from "../http.mjs";
const KEY_RE = /^([A-Z][A-Z0-9_]*)-(\d+)$/i;
const PR_URL_RE = /^https?:\/\/[^/]+\/.+\/(?:pull|pulls|merge_requests|pullrequest)\/(\d+)(?:[/?#]|$)/i;
const DONE_STATUS_RE = /^(done|closed|resolved|canceled|cancelled)$/i;
const issueKey = (repo, n) => `${repo}-${n}`;
const parseKey = (key) => {
  const m = KEY_RE.exec(key);
  return m?.[1] && m[2] ? { repo: m[1], number: Number(m[2]) } : null;
};
const stateOf = (status) => status?.statusCategory?.key === "done" || DONE_STATUS_RE.test(status?.name ?? "") ? "CLOSED" : "OPEN";
const reasonOf = (status, resolution) => {
  if (stateOf(status) !== "CLOSED") return null;
  const name = resolution?.name ?? "";
  if (/duplicate/i.test(name)) return "DUPLICATE";
  if (/won'?t|cannot|declined/i.test(name)) return "NOT_PLANNED";
  return "COMPLETED";
};
const userLogin = (user) => user?.name || user?.emailAddress || user?.accountId || null;
const escapeJql = (value) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
const jqlDate = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
function adfToMarkdown(doc) {
  if (typeof doc === "string") return doc;
  if (!doc || typeof doc !== "object") return "";
  const inline = (nodes) => (nodes ?? []).map((n) => {
    if (n.type === "hardBreak") return "\n";
    if (n.type === "mention") return String(n.attrs?.["text"] ?? "");
    if (n.type === "inlineCard") return String(n.attrs?.["url"] ?? "");
    if (n.type === "text") {
      let out = n.text ?? "";
      for (const m of n.marks ?? []) {
        if (m.type === "code") out = `\`${out}\``;
        else if (m.type === "strong") out = `**${out}**`;
        else if (m.type === "em") out = `*${out}*`;
        else if (m.type === "strike") out = `~~${out}~~`;
        else if (m.type === "link" && typeof m.attrs?.["href"] === "string") out = `[${out}](${m.attrs["href"]})`;
      }
      return out;
    }
    return inline(n.content);
  }).join("");
  const block = (node) => {
    switch (node.type) {
      case "doc":
        return (node.content ?? []).map(block).filter(Boolean).join("\n\n");
      case "paragraph":
        return inline(node.content);
      case "heading":
        return `${"#".repeat(Math.min(6, Math.max(1, Number(node.attrs?.["level"] ?? 1))))} ${inline(node.content)}`;
      case "codeBlock": {
        const lang = typeof node.attrs?.["language"] === "string" ? node.attrs["language"] : "";
        return `\`\`\`${lang}
${(node.content ?? []).map((c) => c.text ?? "").join("")}
\`\`\``;
      }
      case "blockquote":
        return (node.content ?? []).map(block).join("\n").split("\n").map((l) => `> ${l}`).join("\n");
      case "bulletList":
        return (node.content ?? []).map((li) => `- ${(li.content ?? []).map(block).join("\n  ")}`).join("\n");
      case "orderedList":
        return (node.content ?? []).map((li, i) => `${i + 1}. ${(li.content ?? []).map(block).join("\n   ")}`).join("\n");
      case "rule":
        return "---";
      default:
        return (node.content ?? []).map(block).filter(Boolean).join("\n");
    }
  };
  return block(doc);
}
function inlineToAdf(text) {
  const nodes = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[([^\]]+)\]\(([^)]+)\))/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) nodes.push({ type: "text", text: text.slice(last, idx) });
    const tok = m[0];
    if (tok.startsWith("`")) nodes.push({ type: "text", text: tok.slice(1, -1), marks: [{ type: "code" }] });
    else if (tok.startsWith("**")) nodes.push({ type: "text", text: tok.slice(2, -2), marks: [{ type: "strong" }] });
    else if (tok.startsWith("*")) nodes.push({ type: "text", text: tok.slice(1, -1), marks: [{ type: "em" }] });
    else if (m[2] !== void 0 && m[3] !== void 0) nodes.push({ type: "text", text: m[2], marks: [{ type: "link", attrs: { href: m[3] } }] });
    last = idx + tok.length;
  }
  if (last < text.length) nodes.push({ type: "text", text: text.slice(last) });
  return nodes;
}
function markdownToAdf(markdown) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const content = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = /^```(\S*)\s*$/.exec(line);
    if (fence) {
      const lang = fence[1] || void 0;
      const body = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i] ?? "")) body.push(lines[i++] ?? "");
      if (i < lines.length) i++;
      const text = body.join("\n");
      content.push({ type: "codeBlock", ...lang ? { attrs: { language: lang } } : {}, content: text ? [{ type: "text", text }] : [] });
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading?.[1] && heading[2]) {
      content.push({ type: "heading", attrs: { level: heading[1].length }, content: inlineToAdf(heading[2]) });
      i++;
      continue;
    }
    if (/^(?:---+|\*\*\*+)\s*$/.test(line)) {
      content.push({ type: "rule" });
      i++;
      continue;
    }
    if (line.startsWith("> ")) {
      const quoted = [];
      while (i < lines.length && (lines[i] ?? "").startsWith("> ")) quoted.push((lines[i++] ?? "").slice(2));
      content.push({ type: "blockquote", content: [{ type: "paragraph", content: inlineToAdf(quoted.join("\n")) }] });
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i] ?? "")) {
        items.push({ type: "listItem", content: [{ type: "paragraph", content: inlineToAdf((lines[i++] ?? "").replace(/^[-*]\s+/, "")) }] });
      }
      content.push({ type: "bulletList", content: items });
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i] ?? "")) {
        items.push({ type: "listItem", content: [{ type: "paragraph", content: inlineToAdf((lines[i++] ?? "").replace(/^\d+\.\s+/, "")) }] });
      }
      content.push({ type: "orderedList", content: items });
      continue;
    }
    const para = [];
    do {
      para.push(lines[i++] ?? "");
    } while (i < lines.length && (lines[i] ?? "").trim() && !/^(```|#{1,6}\s|>\s|[-*]\s|\d+\.\s|---+\s*$|\*\*\*+\s*$)/.test(lines[i] ?? ""));
    content.push({ type: "paragraph", content: inlineToAdf(para.join("\n")) });
  }
  return { type: "doc", version: 1, content };
}
function closingFromLinks(key, links) {
  const keyMatch = new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
  const out = [];
  for (const link of links) {
    const url = link.object?.url ?? "";
    const m = PR_URL_RE.exec(url);
    if (!m?.[1]) continue;
    const title = link.object?.title ?? "";
    const summary = link.object?.summary ?? "";
    const branchMatch = /(?:branch[:\s]+)([^\s,)]+)/i.exec(summary) ?? /(?:branch[:\s]+)([^\s,)]+)/i.exec(title);
    const headRefName = branchMatch?.[1] ?? "";
    if (!keyMatch.test(title) && !keyMatch.test(summary) && !keyMatch.test(headRefName)) continue;
    const statusText = (link.object?.status?.icon?.title ?? "").toLowerCase();
    const state = statusText.includes("merged") ? "MERGED" : statusText.includes("closed") || statusText.includes("declined") || link.object?.status?.resolved ? "CLOSED" : "OPEN";
    out.push({ number: Number(m[1]), state, headRefName, headRefOid: "", isCrossRepository: false });
  }
  return out;
}
function solvedFromLinks(key, links) {
  const keyMatch = new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
  const out = [];
  for (const link of links) {
    const url = link.object?.url ?? "";
    const m = /^https?:\/\/[^/]+\/(.+?)(?:\/-)?\/(?:pull|pulls|merge_requests|pullrequest)\/(\d+)(?:[/?#]|$)/i.exec(url);
    if (!m?.[1]) continue;
    const title = link.object?.title ?? "";
    const summary = link.object?.summary ?? "";
    const branchMatch = /(?:branch[:\s]+)([^\s,)]+)/i.exec(summary) ?? /(?:branch[:\s]+)([^\s,)]+)/i.exec(title);
    const headRefName = branchMatch?.[1] ?? "";
    if (!keyMatch.test(title) && !keyMatch.test(summary) && !keyMatch.test(headRefName)) continue;
    const statusText = (link.object?.status?.icon?.title ?? "").toLowerCase();
    const merged = statusText.includes("merged");
    out.push({ title, merged, mergedAt: null, baseRefOid: "", mergeCommit: null, baseRepository: m[1], changedFiles: 0, files: [] });
  }
  return out;
}
function descriptionEditors(changelog) {
  if (!changelog || (changelog.total ?? changelog.histories.length) > changelog.histories.length) return [UNKNOWN_EDITOR];
  const edits = changelog.histories.filter((h) => h.items.some((item) => item.field === "description"));
  return edits.map((h) => h.author ? { author: userLogin(h.author), association: "NONE" } : UNKNOWN_EDITOR);
}
function changelogEvents(histories) {
  const sorted = [...histories].sort((a, b) => a.created.localeCompare(b.created));
  const events = [];
  for (const h of sorted) {
    const actor = userLogin(h.author);
    for (const item of h.items) {
      if (item.field === "labels") {
        const before = new Set((item.fromString ?? "").split(/\s+/).filter(Boolean));
        const after = new Set((item.toString ?? "").split(/\s+/).filter(Boolean));
        for (const label of after) if (!before.has(label)) events.push({ event: "labeled", label, actor, at: h.created });
        for (const label of before) if (!after.has(label)) events.push({ event: "unlabeled", label, actor, at: h.created });
      } else if (item.field === "status") {
        const fromDone = DONE_STATUS_RE.test(item.fromString ?? "");
        const toDone = DONE_STATUS_RE.test(item.toString ?? "");
        if (item.toString) events.push({ event: "moved", label: null, actor, at: h.created, to: item.toString });
        if (!fromDone && toDone) events.push({ event: "closed", label: null, actor, at: h.created });
        else if (fromDone && !toDone) events.push({ event: "reopened", label: null, actor, at: h.created });
      } else if (item.field === "assignee" && (item.to || item.toString)) {
        events.push({ event: "assigned", label: null, actor, at: h.created, to: item.to || item.toString || "" });
      }
    }
  }
  return events;
}
const etagCache = /* @__PURE__ */ new Map();
const jiraIssues = (run = httpRunner()) => {
  const config = () => {
    const raw = (process.env["JIRA_URL"] || "https://jira.atlassian.net").replace(/\/+$/, "");
    const base = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const cloud = /\.atlassian\.net$/i.test(new URL(base).hostname);
    const api = `${base}/rest/api/${cloud ? "3" : "2"}`;
    const token = process.env["JIRA_API_TOKEN"];
    const email = process.env["JIRA_EMAIL"];
    const headers = {};
    if (token) {
      headers["Authorization"] = cloud && email ? `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}` : `Bearer ${token}`;
    }
    return { base, cloud, api, headers };
  };
  const encodeBody = (text, cloud) => cloud ? markdownToAdf(text) : text;
  const getJson = (path, cached = false, cacheable) => {
    const { api, headers } = config();
    const url = `${api}${path}`;
    if (cached) {
      const res = conditionalGet(run, url, { Accept: "application/json", ...headers }, etagCache, cacheable ? (r) => cacheable(JSON.parse(r.body)) : void 0);
      return JSON.parse(res.body);
    }
    return json(run, "GET", url, { headers }).data;
  };
  const searchIssues = (jql, fields, limit) => {
    const { cloud, api, headers } = config();
    const out = [];
    if (cloud) {
      let nextPageToken;
      while (out.length < limit) {
        const maxResults = Math.min(100, limit - out.length);
        const { data } = json(run, "POST", `${api}/search/jql`, {
          headers,
          body: { jql, maxResults, fields, ...nextPageToken ? { nextPageToken } : {} }
        });
        out.push(...data.issues ?? []);
        if (data.isLast || !data.nextPageToken || !data.issues?.length) break;
        nextPageToken = data.nextPageToken;
      }
      return out.slice(0, limit);
    }
    let startAt = 0;
    while (out.length < limit) {
      const maxResults = Math.min(100, limit - out.length);
      const { data } = json(run, "POST", `${api}/search`, {
        headers,
        body: { jql, startAt, maxResults, fields }
      });
      const batch = data.issues ?? [];
      out.push(...batch);
      startAt += batch.length;
      if (!batch.length || data.total !== void 0 && out.length >= data.total) break;
    }
    return out.slice(0, limit);
  };
  const readChangelog = (repo, n, cached) => {
    const { cloud } = config();
    const key = encodeURIComponent(issueKey(repo, n));
    if (cloud) {
      try {
        const all = [];
        let startAt = 0;
        for (; ; ) {
          const page = getJson(
            `/issue/${key}/changelog?startAt=${startAt}&maxResults=100`,
            cached && startAt === 0,
            (p) => Boolean(p.isLast) || p.total !== void 0 && (p.values?.length ?? 0) >= p.total
          );
          const batch = page.values ?? [];
          all.push(...batch);
          startAt += batch.length;
          if (page.isLast || !batch.length || page.total !== void 0 && startAt >= page.total) break;
        }
        return changelogEvents(all);
      } catch (e) {
        if (!isNotFound(e)) throw e;
      }
    }
    const issue = getJson(`/issue/${key}?expand=changelog&fields=status,labels`, cached);
    return changelogEvents(issue.changelog?.histories ?? []);
  };
  const issues = {
    list: (repo, { state, label, search, limit }) => {
      const { base } = config();
      const parts = [`project = "${escapeJql(repo)}"`];
      if (state === "open") parts.push("statusCategory != Done");
      else if (state === "closed") parts.push("statusCategory = Done");
      if (label !== void 0) parts.push(`labels = "${escapeJql(label)}"`);
      if (search !== void 0) {
        const parsed = parseSearch(search);
        if (parsed.text) {
          if (parsed.inTitle && !parsed.inBody) parts.push(`summary ~ "${escapeJql(parsed.text)}"`);
          else if (parsed.inBody && !parsed.inTitle) parts.push(`description ~ "${escapeJql(parsed.text)}"`);
          else parts.push(`text ~ "${escapeJql(parsed.text)}"`);
        }
        if (parsed.authorMe) parts.push("reporter = currentUser()");
        else if (parsed.author) parts.push(`reporter = "${escapeJql(parsed.author)}"`);
      }
      const jql = `${parts.join(" AND ")} ORDER BY created DESC`;
      const issues2 = searchIssues(jql, ["summary", "description", "status", "labels", "created", "updated", "resolutiondate"], limit);
      return issues2.map((i) => {
        const parsed = parseKey(i.key);
        return {
          number: parsed?.number ?? Number(i.id),
          title: i.fields.summary ?? "",
          state: stateOf(i.fields.status),
          body: adfToMarkdown(i.fields.description),
          url: `${base}/browse/${i.key}`,
          labels: (i.fields.labels ?? []).map((name) => ({ name })),
          createdAt: i.fields.created ?? "",
          updatedAt: i.fields.updated ?? "",
          closedAt: i.fields.resolutiondate ?? null
        };
      });
    },
    inventory: (repo, state) => {
      const { base, cloud, api, headers } = config();
      const parts = [`project = "${escapeJql(repo)}"`];
      if (state === "open") parts.push("statusCategory != Done");
      else if (state === "closed") parts.push("statusCategory = Done");
      const jql = `${parts.join(" AND ")} ORDER BY created ASC`;
      const fields = ["summary", "description", "status", "resolution", "resolutiondate", "labels", "created", "updated", "fixVersions", "reporter", "creator", "assignee", "comment"];
      const issues2 = [];
      const failures = [];
      let complete = false;
      const append = (batch) => {
        for (const i of batch) {
          const parsed = parseKey(i.key);
          const num = parsed?.number ?? Number(i.id);
          const commentList = i.fields.comment?.comments ?? [];
          const totalComments = i.fields.comment?.total ?? commentList.length;
          const capped = commentList.slice(0, 100);
          if (totalComments > capped.length) {
            failures.push({ at: `issue ${num}`, error: `${capped.length} of ${totalComments} comments fetched` });
          }
          let closedBy = [];
          try {
            closedBy = closingFromLinks(i.key, getJson(`/issue/${encodeURIComponent(i.key)}/remotelink`));
          } catch (e) {
            failures.push({ at: `issue ${num}`, error: firstErrorLine(e) });
          }
          const assigneeLogin = userLogin(i.fields.assignee);
          issues2.push({
            number: num,
            title: i.fields.summary ?? "",
            body: adfToMarkdown(i.fields.description),
            state: stateOf(i.fields.status),
            stateReason: reasonOf(i.fields.status, i.fields.resolution),
            url: `${base}/browse/${i.key}`,
            createdAt: i.fields.created ?? "",
            updatedAt: i.fields.updated ?? "",
            closedAt: i.fields.resolutiondate ?? null,
            author: { login: userLogin(i.fields.reporter ?? i.fields.creator) },
            labels: { nodes: (i.fields.labels ?? []).map((name) => ({ name })) },
            milestone: i.fields.fixVersions?.[0] ? { title: i.fields.fixVersions[0].name } : null,
            assignees: { nodes: assigneeLogin ? [{ login: assigneeLogin }] : [] },
            comments: {
              totalCount: totalComments,
              nodes: capped.map((c) => ({
                author: { login: userLogin(c.author) },
                body: adfToMarkdown(c.body),
                createdAt: c.created,
                url: `${base}/browse/${i.key}?focusedCommentId=${c.id}`
              }))
            },
            closedByPullRequestsReferences: {
              nodes: closedBy.map((pr) => ({ number: pr.number, state: pr.state, mergedAt: null }))
            }
          });
        }
      };
      if (cloud) {
        let nextPageToken;
        for (; ; ) {
          const at = `page after ${nextPageToken ?? "start"}`;
          let data;
          try {
            data = json(run, "POST", `${api}/search/jql`, {
              headers,
              body: { jql, maxResults: 50, fields, ...nextPageToken ? { nextPageToken } : {} }
            }).data;
          } catch (e) {
            failures.push({ at, error: firstErrorLine(e) });
            break;
          }
          const batch = data.issues ?? [];
          append(batch);
          if (data.isLast || !data.nextPageToken || !batch.length) {
            complete = true;
            break;
          }
          if (data.nextPageToken === nextPageToken) {
            failures.push({ at, error: "a next page without a new cursor" });
            break;
          }
          nextPageToken = data.nextPageToken;
        }
      } else {
        let startAt = 0;
        for (; ; ) {
          const at = `page at ${startAt}`;
          let data;
          try {
            data = json(run, "POST", `${api}/search`, {
              headers,
              body: { jql, startAt, maxResults: 50, fields }
            }).data;
          } catch (e) {
            failures.push({ at, error: firstErrorLine(e) });
            break;
          }
          const batch = data.issues ?? [];
          append(batch);
          startAt += batch.length;
          if (!batch.length || data.total !== void 0 && startAt >= data.total) {
            complete = true;
            break;
          }
        }
      }
      return { viewerPermission: null, complete, issues: issues2, failures };
    },
    solved: (repo, numbers) => {
      const issues2 = /* @__PURE__ */ new Map();
      for (const n of numbers) {
        const key = issueKey(repo, n);
        try {
          const i = getJson(`/issue/${encodeURIComponent(key)}?fields=summary,description`);
          const links = getJson(`/issue/${encodeURIComponent(key)}/remotelink`);
          issues2.set(n, { title: i.fields.summary ?? "", body: adfToMarkdown(i.fields.description), closedBy: solvedFromLinks(key, links) });
        } catch (e) {
          if (!isNotFound(e)) throw e;
        }
      }
      return { repo, issues: issues2 };
    },
    updatedSince: (repo, since, limit) => {
      const sinceMs = Date.parse(since);
      const wideSince = Number.isNaN(sinceMs) ? since : new Date(sinceMs - 14 * 36e5).toISOString();
      const jql = `project = "${escapeJql(repo)}" AND updated >= "${escapeJql(jqlDate(wideSince))}" ORDER BY updated DESC`;
      const { base } = config();
      return searchIssues(jql, ["summary", "reporter", "creator", "labels", "created", "updated"], limit).filter((i) => Number.isNaN(sinceMs) || !i.fields.updated || Date.parse(i.fields.updated) >= sinceMs).map((i) => ({
        number: parseKey(i.key)?.number ?? Number(i.id),
        url: `${base}/browse/${i.key}`,
        createdAt: i.fields.created ?? "",
        pullRequest: false,
        title: i.fields.summary ?? "",
        user: { login: userLogin(i.fields.reporter ?? i.fields.creator) },
        labels: i.fields.labels ?? []
      }));
    },
    view: (repo, n) => {
      const i = getJson(`/issue/${encodeURIComponent(issueKey(repo, n))}`);
      return {
        state: stateOf(i.fields.status),
        stateReason: reasonOf(i.fields.status, i.fields.resolution),
        title: i.fields.summary ?? "",
        body: adfToMarkdown(i.fields.description),
        labels: (i.fields.labels ?? []).map((name) => ({ name })),
        milestone: i.fields.fixVersions?.[0]?.name ?? null,
        createdAt: i.fields.created ?? "",
        updatedAt: i.fields.updated ?? ""
      };
    },
    read: (repo, n) => {
      const { base } = config();
      const i = getJson(`/issue/${encodeURIComponent(issueKey(repo, n))}?expand=changelog`);
      const author = userLogin(i.fields.creator);
      const parsed = parseKey(i.key);
      return {
        author,
        association: "NONE",
        editors: descriptionEditors(i.changelog),
        body: adfToMarkdown(i.fields.description),
        at: i.fields.created ?? "",
        url: `${base}/browse/${i.key}`,
        number: parsed?.number ?? n,
        title: i.fields.summary ?? "",
        state: stateOf(i.fields.status),
        labels: (i.fields.labels ?? []).map((name) => ({ name })),
        repo: i.fields.project?.key ?? parsed?.repo ?? repo,
        pullRequest: false
      };
    },
    closing: (repo, n) => {
      const key = issueKey(repo, n);
      let i;
      try {
        i = getJson(`/issue/${encodeURIComponent(key)}?fields=status,labels`);
      } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
      const links = getJson(`/issue/${encodeURIComponent(key)}/remotelink`);
      return { state: stateOf(i.fields.status), labels: i.fields.labels ?? [], closedBy: closingFromLinks(key, links) };
    },
    issue: (repo, n) => {
      const key = issueKey(repo, n);
      let i;
      try {
        i = getJson(`/issue/${encodeURIComponent(key)}?fields=status,summary,description,created,updated,labels`);
      } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
      const links = getJson(`/issue/${encodeURIComponent(key)}/remotelink`);
      const closedBy = closingFromLinks(key, links).filter((pr) => pr.state !== "CLOSED").slice(0, 50).map(({ state, isCrossRepository }) => ({ state, isCrossRepository }));
      return {
        state: stateOf(i.fields.status),
        title: i.fields.summary ?? "",
        body: adfToMarkdown(i.fields.description),
        createdAt: i.fields.created ?? "",
        updatedAt: i.fields.updated ?? "",
        labels: i.fields.labels ?? [],
        closedBy
      };
    },
    labelled: (items) => items.map(({ repo, number }) => {
      try {
        const i = getJson(`/issue/${encodeURIComponent(issueKey(repo, number))}?fields=labels`);
        const added = readChangelog(repo, number, false).filter((e) => e.event === "labeled" && e.label !== null).map((e) => ({ label: e.label, labelUpdatedAt: e.at, at: e.at, actor: e.actor })).slice(-50);
        return { labels: i.fields.labels ?? [], added };
      } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
    }),
    id: (repo, n) => getJson(`/issue/${encodeURIComponent(issueKey(repo, n))}?fields=id`).id,
    lastComment: (repo, n) => {
      const { cloud } = config();
      const encoded = encodeURIComponent(issueKey(repo, n));
      if (cloud) {
        const data = getJson(`/issue/${encoded}/comment?orderBy=-created&maxResults=1`);
        return adfToMarkdown(data.comments[0]?.body);
      }
      const first = getJson(`/issue/${encoded}/comment?startAt=0&maxResults=1`);
      if (first.total <= 1) return adfToMarkdown(first.comments[0]?.body);
      const last = getJson(`/issue/${encoded}/comment?startAt=${first.total - 1}&maxResults=1`);
      return adfToMarkdown(last.comments.at(-1)?.body);
    },
    create: (repo, title, labels, body) => {
      const { base, cloud, api, headers } = config();
      const { data } = json(run, "POST", `${api}/issue`, {
        headers,
        body: {
          fields: {
            project: { key: repo },
            summary: title,
            description: encodeBody(body, cloud),
            issuetype: { name: "Task" },
            ...labels.length ? { labels } : {}
          }
        }
      });
      return `${base}/browse/${data.key}`;
    },
    edit: (repo, n, { title, body, addLabels = [], removeLabels = [], milestone }) => {
      const { cloud, api, headers } = config();
      const fields = {};
      if (title !== void 0) fields["summary"] = title;
      if (body !== void 0) fields["description"] = encodeBody(body, cloud);
      if (milestone === null) fields["fixVersions"] = [];
      else if (milestone !== void 0) fields["fixVersions"] = [{ name: milestone }];
      const labelOps = [...addLabels.map((add) => ({ add })), ...removeLabels.map((remove) => ({ remove }))];
      const payload = {};
      if (Object.keys(fields).length) payload["fields"] = fields;
      if (labelOps.length) payload["update"] = { labels: labelOps };
      if (Object.keys(payload).length) json(run, "PUT", `${api}/issue/${encodeURIComponent(issueKey(repo, n))}`, { headers, body: payload });
    },
    close: (repo, n, { reason, duplicateOf, comment }) => {
      const { cloud, api, headers } = config();
      const key = issueKey(repo, n);
      if (comment !== void 0) {
        json(run, "POST", `${api}/issue/${encodeURIComponent(key)}/comment`, { headers, body: { body: encodeBody(comment, cloud) } });
      }
      if (duplicateOf !== void 0) {
        json(run, "POST", `${api}/issueLink`, {
          headers,
          body: { type: { name: "Duplicate" }, outwardIssue: { key }, inwardIssue: { key: issueKey(repo, duplicateOf) } }
        });
      }
      const { transitions } = getJson(`/issue/${encodeURIComponent(key)}/transitions?expand=transitions.fields`);
      const done = transitions.filter((t) => t.to.statusCategory?.key === "done" || DONE_STATUS_RE.test(t.to.name));
      const target = done[0];
      if (!target) throw new Error(`Jira: no closing transition available for ${key}`);
      const resolutionName = duplicateOf !== void 0 ? "Duplicate" : /^not[_ ]planned$/i.test(reason ?? "") ? "Won't Do" : "Done";
      const hasResolution = target.fields !== void 0 && Object.hasOwn(target.fields, "resolution");
      json(run, "POST", `${api}/issue/${encodeURIComponent(key)}/transitions`, {
        headers,
        body: { transition: { id: target.id }, ...hasResolution ? { fields: { resolution: { name: resolutionName } } } : {} }
      });
    },
    reopen: (repo, n) => {
      const { api, headers } = config();
      const key = issueKey(repo, n);
      const { transitions } = getJson(`/issue/${encodeURIComponent(key)}/transitions`);
      const target = transitions.find((t) => /reopen/i.test(t.name)) ?? transitions.find((t) => t.to.statusCategory?.key === "new") ?? transitions.find((t) => t.to.statusCategory?.key !== "done");
      if (!target) throw new Error(`Jira: no reopen transition available for ${key}`);
      json(run, "POST", `${api}/issue/${encodeURIComponent(key)}/transitions`, { headers, body: { transition: { id: target.id } } });
    },
    canCloseAsDuplicate: () => true,
    addLabel: (repo, n, name) => {
      const { api, headers } = config();
      json(run, "PUT", `${api}/issue/${encodeURIComponent(issueKey(repo, n))}`, { headers, body: { update: { labels: [{ add: name }] } } });
    },
    removeLabel: (repo, n, name) => {
      const { api, headers } = config();
      const key = issueKey(repo, n);
      const i = getJson(`/issue/${encodeURIComponent(key)}?fields=labels`);
      if (!(i.fields.labels ?? []).includes(name)) throw httpError(404, `Label ${name} is not on ${key}`);
      json(run, "PUT", `${api}/issue/${encodeURIComponent(key)}`, { headers, body: { update: { labels: [{ remove: name }] } } });
    },
    // Jira creates labels automatically when added to an issue; there is no separate label creation endpoint.
    createLabel: () => {
    },
    comments: (repo, n, cached) => {
      const { base } = config();
      const key = issueKey(repo, n);
      const all = [];
      let startAt = 0;
      for (; ; ) {
        const page = getJson(
          `/issue/${encodeURIComponent(key)}/comment?startAt=${startAt}&maxResults=100`,
          cached && startAt === 0,
          (p) => p.total < 100 && p.comments.length >= p.total
        );
        all.push(...page.comments);
        if (all.length >= page.total || !page.comments.length) break;
        startAt += page.comments.length;
      }
      return all.sort((a, b) => a.created.localeCompare(b.created)).map((c) => {
        const author = userLogin(c.author);
        const edited = c.updated !== void 0 && c.updated !== c.created;
        const editors = c.updateAuthor ? edited ? [{ author: userLogin(c.updateAuthor), association: "NONE" }] : [] : edited ? [UNKNOWN_EDITOR] : [];
        return { author, association: "NONE", editors, body: adfToMarkdown(c.body), at: c.created, url: `${base}/browse/${key}?focusedCommentId=${c.id}` };
      });
    },
    comment: (repo, n, body) => {
      const { base, cloud, api, headers } = config();
      const key = issueKey(repo, n);
      const { data } = json(run, "POST", `${api}/issue/${encodeURIComponent(key)}/comment`, {
        headers,
        body: { body: encodeBody(body, cloud) }
      });
      return `${base}/browse/${key}?focusedCommentId=${data.id}`;
    },
    login: () => named(userLogin(getJson("/myself")), "Jira"),
    // The project permissions of the account: administer, edit issues, comment, browse.
    viewerPermission: (repo) => {
      const { permissions } = getJson(`/mypermissions?projectKey=${encodeURIComponent(repo)}&permissions=ADMINISTER_PROJECTS,EDIT_ISSUES,ADD_COMMENTS,BROWSE_PROJECTS`);
      const has = (name) => permissions?.[name]?.havePermission === true;
      return has("ADMINISTER_PROJECTS") ? "ADMIN" : has("EDIT_ISSUES") ? "WRITE" : has("ADD_COMMENTS") ? "TRIAGE" : has("BROWSE_PROJECTS") ? "READ" : "";
    },
    questionRead: (repo, n, label) => questionReadOf(issues)(repo, n, label),
    // issue.matched by the trigger's JQL, within the project's open issues.
    triggerEvents: (...ask) => trackerEvents(() => issues, "Jira", (repo, query) => {
      if (/\border\s+by\b/i.test(query)) throw new Error(`issue.matched: leave ORDER BY out of the JQL: ${query}`);
      const { base } = config();
      return searchIssues(`project = "${escapeJql(repo)}" AND statusCategory != Done AND (${query}) ORDER BY updated DESC`, ["summary", "updated"], 100).filter((i) => i.key.toUpperCase().startsWith(`${repo.toUpperCase()}-`)).map((i) => {
        const n = parseKey(i.key)?.number ?? Number(i.id);
        return issueMatch(`issue:${n}`, i.fields.updated ?? "", n, i.fields.summary ?? "", `${base}/browse/${i.key}`);
      });
    })(...ask),
    events: (repo, n, cached) => readChangelog(repo, n, cached),
    timeline: (repo, n) => readChangelog(repo, n, false),
    // Cloud lists every label by page; Data Center's REST API lists none, so there a label exists once an issue carries it.
    labelNames: () => {
      if (!config().cloud) return null;
      const names = [];
      for (; ; ) {
        const page = getJson(`/label?startAt=${names.length}&maxResults=1000`);
        names.push(...page.values ?? []);
        if (page.isLast !== false || !page.values?.length) return names;
      }
    },
    blockers: (repo, n, cached) => {
      const i = getJson(`/issue/${encodeURIComponent(issueKey(repo, n))}?fields=issuelinks`, cached);
      return (i.fields.issuelinks ?? []).filter((l) => l.inwardIssue && (l.type.name.toLowerCase() === "blocks" || /blocked by/i.test(l.type.inward ?? ""))).flatMap((l) => {
        const parsed = parseKey(l.inwardIssue.key);
        return parsed ? [{ repo: parsed.repo, number: parsed.number, state: stateOf(l.inwardIssue.fields?.status) }] : [];
      });
    },
    // The links whose other end is the outward issue: the ones this item blocks.
    blocking: (repo, n) => {
      const i = getJson(`/issue/${encodeURIComponent(issueKey(repo, n))}?fields=issuelinks`);
      return (i.fields.issuelinks ?? []).filter((l) => l.outwardIssue && (l.type.name.toLowerCase() === "blocks" || /^blocks$/i.test(l.type.outward ?? ""))).flatMap((l) => {
        const parsed = parseKey(l.outwardIssue.key);
        return parsed ? [{ repo: parsed.repo, number: parsed.number, state: stateOf(l.outwardIssue.fields?.status) }] : [];
      });
    },
    addBlocker: (repo, n, id) => {
      const { api, headers } = config();
      const blocker = /^\d+$/.test(id) ? { id } : { key: id };
      json(run, "POST", `${api}/issueLink`, {
        headers,
        body: { type: { name: "Blocks" }, outwardIssue: blocker, inwardIssue: { key: issueKey(repo, n) } }
      });
    },
    removeBlocker: (repo, n, id) => {
      const { api, headers } = config();
      const key = issueKey(repo, n);
      const i = getJson(`/issue/${encodeURIComponent(key)}?fields=issuelinks`);
      const found = (i.fields.issuelinks ?? []).find(
        (l) => l.inwardIssue && (l.type.name.toLowerCase() === "blocks" || /blocked by/i.test(l.type.inward ?? "")) && (l.inwardIssue.id === id || l.inwardIssue.key === id)
      );
      if (!found) throw httpError(404, `Blocker ${id} is not on ${key}`);
      json(run, "DELETE", `${api}/issueLink/${encodeURIComponent(found.id)}`, { headers });
    }
  };
  return issues;
};
export {
  adfToMarkdown,
  jiraIssues,
  markdownToAdf
};

import { byAgent } from "../../core/thread.mjs";
const named = (login, host) => {
  if (!login) throw new Error(`${host} names no authenticated user`);
  return login;
};
function questionReadOf(issues) {
  return (repo, n, label) => {
    const viewer = issues.login(repo);
    const item = issues.read(repo, n, true);
    if (item.pullRequest) throw new Error(`${repo}#${n}: a pull request, whose questions are read on GitHub`);
    const same = (name) => name?.toLowerCase() === label.toLowerCase();
    let labelled = null;
    let unlabelled = null;
    for (const e of issues.events(repo, n, false)) {
      if (!same(e.label)) continue;
      if (e.event === "labeled" && (labelled === null || Date.parse(e.at) > Date.parse(labelled))) labelled = e.at;
      if (e.event === "unlabeled" && (unlabelled === null || Date.parse(e.at) > Date.parse(unlabelled))) unlabelled = e.at;
    }
    const post = (p) => ({
      id: p.url,
      url: p.url,
      author: p.editors.length === 0 ? p.author : null,
      association: p.association,
      body: p.body,
      at: p.at
    });
    const asText = (p) => {
      const out = post(p);
      return out.author === null && byAgent(p.body) ? { ...out, body: "" } : out;
    };
    return {
      repo: item.repo,
      viewer,
      viewerPermission: issues.viewerPermission(item.repo) || null,
      kind: "Issue",
      state: item.state,
      labels: item.labels.map((l) => l.name),
      needsHuman: { label, labelled, unlabelled },
      issue: asText(item),
      comments: issues.comments(item.repo, item.number, false).map(asText),
      reviews: []
    };
  };
}
export {
  named,
  questionReadOf
};

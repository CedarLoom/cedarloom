import {existsSync, statSync} from 'node:fs';
import {dirname, relative, resolve} from 'node:path';

type Node = {type: string; url?: string; value?: string; children?: Node[]};
type File = {path: string};

// Repository docs served as reference pages, by path from the repository root.
export const referencePages: Record<string, {slug: string; title?: string; sidebar_label?: string}> = {
  'README.md': {slug: '/reference', title: 'Get started', sidebar_label: 'Get started'},
  'docs/install.md': {slug: '/reference/install'},
  'docs/plugins/index.md': {slug: '/reference/plugins'},
  'docs/plugins/rules.md': {slug: '/reference/plugins/rules', sidebar_label: 'Working rules, short answers and mishap log'},
  'docs/plugins/questions.md': {slug: '/reference/plugins/questions', sidebar_label: 'Terminal and owner questions'},
  'docs/plugins/guard.md': {slug: '/reference/plugins/guard', sidebar_label: 'Guard rules'},
  'docs/plugins/github.md': {slug: '/reference/plugins/github', sidebar_label: 'GitHub'},
  'docs/plugins/bench.md': {slug: '/reference/plugins/bench', sidebar_label: 'Bench'},
  'docs/plugins/scorers.md': {slug: '/reference/plugins/scorers', sidebar_label: 'Scorer files'},
  'docs/plugins/suites.md': {slug: '/reference/plugins/suites', sidebar_label: 'Bench suite files'},
  'docs/plugins/claude-code.md': {slug: '/reference/plugins/claude-code', sidebar_label: 'Claude Code settings'},
  'docs/plugins/copilot.md': {slug: '/reference/plugins/copilot'},
  'docs/skills.md': {slug: '/reference/skills'},
  'docs/workflow.md': {slug: '/reference/workflow'},
  'docs/review-loop.md': {slug: '/reference/review-loop'},
  'docs/questions.md': {slug: '/reference/questions'},
  'docs/working-rules.md': {slug: '/reference/working-rules'},
  'docs/watcher/index.md': {slug: '/reference/watcher'},
  'docs/watcher/start-order.md': {slug: '/reference/watcher/start-order', sidebar_label: 'Start order and limits'},
  'docs/watcher/follow-ups.md': {slug: '/reference/watcher/follow-ups', sidebar_label: 'Follow-ups and merges'},
  'docs/watcher/scheduled.md': {slug: '/reference/watcher/scheduled', sidebar_label: 'Scheduled work'},
  'docs/watcher/intake.md': {slug: '/reference/watcher/intake', sidebar_label: 'Tickets from alerts'},
  'docs/watcher/chat.md': {slug: '/reference/watcher/chat', sidebar_label: 'Answers from Telegram'},
  'docs/watcher/batch.md': {slug: '/reference/watcher/batch', sidebar_label: 'Batches'},
  'docs/watcher/stacks.md': {slug: '/reference/watcher/stacks', sidebar_label: 'Stacks'},
  'docs/watcher/config.md': {slug: '/reference/watcher/config', sidebar_label: 'Config'},
  'docs/providers/index.md': {slug: '/reference/providers'},
  'docs/providers/session.md': {slug: '/reference/providers/session'},
  'docs/providers/sandbox.md': {slug: '/reference/providers/sandbox', sidebar_label: 'Sandbox'},
  'docs/providers/accounts.md': {slug: '/reference/providers/accounts', sidebar_label: 'Accounts'},
  'docs/providers/models.md': {slug: '/reference/providers/models', sidebar_label: 'Models'},
  'docs/providers/orca.md': {slug: '/reference/providers/orca', sidebar_label: 'Orca'},
  'docs/providers/matrix.md': {slug: '/reference/providers/matrix', sidebar_label: 'Provider matrix'},
  'docs/monitor.md': {slug: '/reference/monitor'},
  'docs/architecture.md': {slug: '/reference/architecture'},
  'docs/stack.md': {slug: '/reference/stack'},
  'docs/development.md': {slug: '/reference/development'},
  'docs/authoring.md': {slug: '/reference/authoring'},
  'docs/releasing.md': {slug: '/reference/releasing'},
  'SECURITY.md': {slug: '/reference/security'},
  'cli/README.md': {slug: '/cli', title: 'CLI'},
};

// The git ref the site links repository files at: the release tag in a release build (the site root), main in the
// /next/ build and in a build without a tag.
export const repoRef = ({next, releaseTag}: {next: boolean; releaseTag?: string}): string =>
  next ? 'main' : (releaseTag ?? 'main');

// Relative links in the docs: a link to another reference page stays for Docusaurus to resolve; a link to any other
// repository file or folder becomes its GitHub URL at `ref`. A link to a missing path fails the build.
export function repoLinks({root, repo, ref}: {root: string; repo: string; ref: string}) {
  const rewrite = (url: string, file: File): string => {
    if (/^([a-z][a-z0-9+.-]*:|#|\/)/i.test(url)) return url;
    const [path = '', hash = ''] = url.split('#');
    const target = resolve(dirname(file.path), path);
    const fromRoot = relative(root, target);
    if (fromRoot in referencePages) return url;
    if (!existsSync(target)) throw new Error(`${relative(root, file.path)}: link to a missing path ${url}`);
    const kind = statSync(target).isDirectory() ? 'tree' : 'blob';
    return `${repo}/${kind}/${ref}/${fromRoot}${hash ? `#${hash}` : ''}`;
  };
  const walk = (node: Node, file: File) => {
    if ((node.type === 'link' || node.type === 'definition') && node.url) node.url = rewrite(node.url, file);
    // The README's logo picks its file by the system color scheme, not the site's theme toggle, so the site leaves it out.
    if (!node.children) return;
    node.children = node.children.filter((child) => !(child.type === 'html' && child.value?.includes('<picture')));
    node.children.forEach((child) => walk(child, file));
  };
  return () => (tree: Node, file: File) => walk(tree, file);
}

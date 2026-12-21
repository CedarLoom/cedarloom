// Generated from en.po by `pnpm --filter @cedarloom/core run messages`; do not edit.

/**
 * The message ids of namespace core.
 * @public a catalog lists every id, whether its package reads the list or not.
 */
export const MESSAGE_IDS = [
  'api.bad-fields',
  'api.bad-request',
  'api.internal',
  'api.not-found',
  'apply.backup-failed',
  'apply.no-hard-links',
  'apply.recovered',
  'apply.unsettled',
  'apply.write-mismatch',
  'artifact.unknown',
  'attention.check-failed',
  'attention.check-warned',
  'attention.choices-critical',
  'attention.choices-made',
  'attention.clear',
  'attention.health',
  'attention.job-capped',
  'attention.job-set-aside',
  'attention.owner-step',
  'attention.poll-stale',
  'attention.pull-needs-owner',
  'attention.task-gave-up',
  'attention.usage-near',
  'attention.verdict',
  'attention.watcher-restarted',
  'attention.watcher-stopped',
  'bench.no-suggestion',
  'bench.running',
  'bench.state-unreadable',
  'bench.truncated',
  'bench.unreadable',
  'change.already-undone',
  'change.not-found',
  'cli.bad-value',
  'cli.flag-conflict',
  'cli.internal',
  'cli.mismatch',
  'cli.missing-argument',
  'cli.surplus-argument',
  'cli.unknown-flag',
  'command.failed',
  'command.missing',
  'command.partial',
  'command.shape',
  'command.stopped',
  'command.unreadable',
  'config.feature',
  'config.refused',
  'config.scope',
  'extension.action-long',
  'extension.action-short',
  'extension.action-size',
  'extension.action-unconfirmed',
  'extension.action-unknown',
  'extension.ambiguous',
  'extension.catalog-unknown',
  'extension.commit-changed',
  'extension.confirm-id',
  'extension.data',
  'extension.grant-unknown',
  'extension.id-mismatch',
  'extension.id-mismatch-kept',
  'extension.installed',
  'extension.kind',
  'extension.not-installed',
  'extension.run-not-asking',
  'extension.run-unknown',
  'extension.runs-busy',
  'extension.setting-unknown',
  'extension.unapproved',
  'extension.unknown',
  'flow.conflict',
  'flow.invalid',
  'flow.size',
  'flow.unknown',
  'journal.unreadable',
  'node.version-unsupported',
  'plan.file-changed',
  'plan.folder-denied',
  'plan.name-not-portable',
  'plan.name-too-long',
  'plan.not-text',
  'plan.path-nested',
  'plan.path-outside-roots',
  'plan.path-through-file',
  'plan.spelling-clash',
  'plan.stale',
  'plan.symlink',
  'plan.text-mismatch',
  'project.clone-unknown',
  'project.path-unresolvable',
  'recovery.skipped',
  'run.streams-busy',
  'run.unknown',
  'server.listen-failed',
  'server.port-in-use',
  'session.cookie',
  'session.csrf',
  'session.host',
  'session.origin',
  'session.token',
  'setting.file',
  'setting.size',
  'setting.unknown',
  'store.locked',
  'store.unreadable',
  'store.version-unsupported',
  'trigger.refused',
  'trigger.unknown',
  'undo.backup-changed',
  'undo.backup-missing',
  'undo.file-changed',
  'undo.replaced',
  'undo.result-kept',
  'undo.unsettled',
] as const;

/**
 * The ICU arguments of each message, by id: the parameter names of its code.
 * @public a catalog lists every id's arguments, whether its package reads the map or not.
 */
export interface MessagePlaceholders {
  'api.bad-fields': 'issues';
  'api.bad-request': never;
  'api.internal': never;
  'api.not-found': never;
  'apply.backup-failed': 'cause' | 'change' | 'path';
  'apply.no-hard-links': 'path';
  'apply.recovered': 'change' | 'path';
  'apply.unsettled': 'change' | 'path';
  'apply.write-mismatch': 'change' | 'path';
  'artifact.unknown': 'id' | 'run';
  'attention.check-failed': 'check' | 'detail';
  'attention.check-warned': 'check' | 'detail';
  'attention.choices-critical': 'count';
  'attention.choices-made': 'count';
  'attention.clear': never;
  'attention.health': 'check' | 'threshold' | 'value';
  'attention.job-capped': 'at' | 'job';
  'attention.job-set-aside': 'job' | 'task';
  'attention.owner-step': 'reason' | 'step';
  'attention.poll-stale': 'limit' | 'minutes';
  'attention.pull-needs-owner': 'pull' | 'reason';
  'attention.task-gave-up': 'outcome' | 'task';
  'attention.usage-near': 'account' | 'agent' | 'line' | 'over' | 'pct' | 'window';
  'attention.verdict': 'complete' | 'problems' | 'waiting';
  'attention.watcher-restarted': 'cause' | 'count';
  'attention.watcher-stopped': never;
  'bench.no-suggestion': 'risk' | 'suite';
  'bench.running': 'started' | 'suite';
  'bench.state-unreadable': 'path';
  'bench.truncated': 'line' | 'path';
  'bench.unreadable': 'line' | 'path';
  'change.already-undone': 'by' | 'change';
  'change.not-found': 'change';
  'cli.bad-value': 'flag' | 'value';
  'cli.flag-conflict': 'flags';
  'cli.internal': never;
  'cli.mismatch': 'app' | 'version';
  'cli.missing-argument': 'argument' | 'command';
  'cli.surplus-argument': 'argument' | 'command';
  'cli.unknown-flag': 'command' | 'flag';
  'command.failed': 'command' | 'exitCode' | 'message';
  'command.missing': 'command';
  'command.partial': 'command' | 'exitCode';
  'command.shape': 'app' | 'command' | 'field' | 'program' | 'version';
  'command.stopped': 'command';
  'command.unreadable': 'command';
  'config.feature': 'key';
  'config.refused': 'key' | 'reason';
  'config.scope': 'key' | 'layer' | 'reason' | 'scope';
  'extension.action-long': 'action' | 'id';
  'extension.action-short': 'action' | 'id';
  'extension.action-size': 'action' | 'id' | 'max';
  'extension.action-unconfirmed': 'action' | 'id';
  'extension.action-unknown': 'action' | 'id';
  'extension.ambiguous': 'command' | 'id' | 'view';
  'extension.catalog-unknown': 'id';
  'extension.commit-changed': 'id';
  'extension.confirm-id': 'id';
  'extension.data': 'field' | 'id' | 'kind' | 'view';
  'extension.grant-unknown': 'action' | 'id';
  'extension.id-mismatch': 'actual' | 'expected';
  'extension.id-mismatch-kept': 'actual' | 'expected' | 'kept';
  'extension.installed': 'id';
  'extension.kind': 'id' | 'kind' | 'view';
  'extension.not-installed': 'id';
  'extension.run-not-asking': 'run';
  'extension.run-unknown': 'run';
  'extension.runs-busy': 'limit';
  'extension.setting-unknown': 'id' | 'setting';
  'extension.unapproved': 'id';
  'extension.unknown': 'id' | 'view';
  'flow.conflict': 'actual' | 'expected' | 'id';
  'flow.invalid': 'reason';
  'flow.size': 'max';
  'flow.unknown': 'id';
  'journal.unreadable': 'count';
  'node.version-unsupported': 'found' | 'required';
  'plan.file-changed': 'path';
  'plan.folder-denied': 'denied' | 'path';
  'plan.name-not-portable': 'path';
  'plan.name-too-long': 'path';
  'plan.not-text': 'path';
  'plan.path-nested': 'path';
  'plan.path-outside-roots': 'path';
  'plan.path-through-file': 'path';
  'plan.spelling-clash': 'other' | 'path';
  'plan.stale': never;
  'plan.symlink': 'path';
  'plan.text-mismatch': 'path';
  'project.clone-unknown': 'clone';
  'project.path-unresolvable': 'path';
  'recovery.skipped': 'change' | 'path';
  'run.streams-busy': 'limit';
  'run.unknown': 'run';
  'server.listen-failed': 'error' | 'port';
  'server.port-in-use': 'port';
  'session.cookie': never;
  'session.csrf': never;
  'session.host': never;
  'session.origin': never;
  'session.token': never;
  'setting.file': 'path' | 'reason';
  'setting.size': 'key' | 'max';
  'setting.unknown': 'key';
  'store.locked': 'path';
  'store.unreadable': 'path';
  'store.version-unsupported': 'found' | 'supported';
  'trigger.refused': 'name' | 'reason';
  'trigger.unknown': 'name';
  'undo.backup-changed': 'path';
  'undo.backup-missing': 'path';
  'undo.file-changed': 'path';
  'undo.replaced': 'by' | 'change';
  'undo.result-kept': 'change' | 'path';
  'undo.unsettled': 'change' | 'unsettled';
}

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
  'artifact.unknown',
  'attention.agent-stuck',
  'attention.bench-regression',
  'attention.check-failed',
  'attention.check-warned',
  'attention.choices-critical',
  'attention.choices-made',
  'attention.health',
  'attention.job-capped',
  'attention.job-set-aside',
  'attention.kaizen-waits',
  'attention.owner-step',
  'attention.poll-stale',
  'attention.pull-needs-owner',
  'attention.round-long',
  'attention.task-gave-up',
  'attention.usage-near',
  'attention.watcher-restarted',
  'attention.watcher-stopped',
  'bench.not-running',
  'bench.running',
  'bench.use-changed',
  'bench.use-partial',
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
  'extension.commit-changed',
  'extension.confirm-id',
  'extension.data',
  'extension.grant-unknown',
  'extension.id-mismatch',
  'extension.installed',
  'extension.kind',
  'extension.not-installed',
  'extension.off',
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
  'history.not-found',
  'history.not-revertable',
  'journal.unreadable',
  'kaizen.running',
  'login.missing',
  'mode.partial',
  'node.version-unsupported',
  'plugin.missing',
  'project.clone-unknown',
  'rule-text.unknown',
  'rule-text.unopened',
  'run.streams-busy',
  'run.unknown',
  'server.listen-failed',
  'server.port-in-use',
  'session.agent',
  'session.cookie',
  'session.csrf',
  'session.host',
  'session.origin',
  'session.token',
  'setting.file',
  'setting.size',
  'setting.unknown',
  'trigger.refused',
  'trigger.unknown',
  'ui.add.action',
  'ui.add.at',
  'ui.add.comes-in',
  'ui.add.entry',
  'ui.add.input',
  'ui.add.labels',
  'ui.add.left-out',
  'ui.add.move',
  'ui.add.move-name',
  'ui.add.moves',
  'ui.add.other',
  'ui.add.remove',
  'ui.add.remove-name',
  'ui.add.removed',
  'ui.add.restored',
  'ui.add.show',
  'ui.add.unread',
  'ui.add.watched',
  'ui.add.way',
  'ui.add.why',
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
  'artifact.unknown': 'id' | 'run';
  'attention.agent-stuck': 'minutes' | 'task';
  'attention.bench-regression': 'after' | 'before' | 'measure' | 'risk' | 'setup';
  'attention.check-failed': 'check' | 'detail';
  'attention.check-warned': 'check' | 'detail';
  'attention.choices-critical': 'count';
  'attention.choices-made': 'count';
  'attention.health': 'check' | 'threshold' | 'value';
  'attention.job-capped': 'at' | 'job';
  'attention.job-set-aside': 'job' | 'task';
  'attention.kaizen-waits': 'causes' | 'score';
  'attention.owner-step': 'reason' | 'step';
  'attention.poll-stale': 'limit' | 'minutes';
  'attention.pull-needs-owner': 'pull' | 'reason';
  'attention.round-long': 'limit' | 'minutes';
  'attention.task-gave-up': 'outcome' | 'task';
  'attention.usage-near': 'account' | 'agent' | 'line' | 'over' | 'pct' | 'shows' | 'window';
  'attention.watcher-restarted': 'cause' | 'count';
  'attention.watcher-stopped': never;
  'bench.not-running': never;
  'bench.running': 'started' | 'suite';
  'bench.use-changed': never;
  'bench.use-partial': 'key' | 'reason' | 'set';
  'cli.bad-value': 'flag' | 'value';
  'cli.flag-conflict': 'flags';
  'cli.internal': 'url';
  'cli.mismatch': 'app' | 'version';
  'cli.missing-argument': 'argument' | 'command';
  'cli.surplus-argument': 'argument' | 'command';
  'cli.unknown-flag': 'command' | 'flag';
  'command.failed': 'command' | 'exitCode' | 'message';
  'command.missing': 'command';
  'command.partial': 'command' | 'exitCode' | 'message';
  'command.shape': 'app' | 'command' | 'field' | 'version';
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
  'extension.commit-changed': 'id';
  'extension.confirm-id': 'id';
  'extension.data': 'field' | 'id' | 'kind' | 'view';
  'extension.grant-unknown': 'action' | 'id';
  'extension.id-mismatch': 'actual' | 'expected';
  'extension.installed': 'id';
  'extension.kind': 'id' | 'kind' | 'view';
  'extension.not-installed': 'id';
  'extension.off': 'id';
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
  'history.not-found': 'at' | 'target';
  'history.not-revertable': 'target';
  'journal.unreadable': 'count';
  'kaizen.running': 'kind';
  'login.missing': 'command';
  'mode.partial': 'command' | 'message' | 'repos';
  'node.version-unsupported': 'found' | 'required';
  'plugin.missing': never;
  'project.clone-unknown': 'clone';
  'rule-text.unknown': 'name';
  'rule-text.unopened': 'file';
  'run.streams-busy': 'limit';
  'run.unknown': 'run';
  'server.listen-failed': 'error' | 'port';
  'server.port-in-use': 'port';
  'session.agent': never;
  'session.cookie': never;
  'session.csrf': never;
  'session.host': never;
  'session.origin': never;
  'session.token': never;
  'setting.file': 'path' | 'reason';
  'setting.size': 'key' | 'max';
  'setting.unknown': 'key';
  'trigger.refused': 'name' | 'reason';
  'trigger.unknown': 'name';
  'ui.add.action': never;
  'ui.add.at': 'path';
  'ui.add.comes-in': 'count' | 'names';
  'ui.add.entry': 'target';
  'ui.add.input': 'way';
  'ui.add.labels': 'names' | 'repo';
  'ui.add.left-out': never;
  'ui.add.move': never;
  'ui.add.move-name': 'repo';
  'ui.add.moves': 'path' | 'repo';
  'ui.add.other': 'repo' | 'target';
  'ui.add.remove': never;
  'ui.add.remove-name': 'repo';
  'ui.add.removed': 'target';
  'ui.add.restored': 'target';
  'ui.add.show': never;
  'ui.add.unread': 'names';
  'ui.add.watched': 'target';
  'ui.add.way': 'way';
  'ui.add.why': 'repo' | 'why';
}

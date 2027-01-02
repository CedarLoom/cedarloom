// The usage line of each of the watcher's subcommands (cedarloom.mts).

export const CAP_USAGE = 'cap <owner/repo#n|KEY-n> <tokens|x2|unlimited>';
export const MODEL_USAGE = 'model list | model choices <owner/repo#n|KEY-n> | model set <owner/repo#n|KEY-n> <cli|app> <model:<value>|effort:<value>|vendor:<value>>... [--expect <iso time|none>] [--until <iso time>] | model clear <owner/repo#n|KEY-n> [--expect <iso time|none>]';
export const QUEUE_USAGE = 'queue add|move|remove <owner/repo#n | KEY-n> [<position>]';
export const ATTENTION_USAGE = 'attention list | attention seen|resolve <id>[=<time>]... | attention restore <id>...';
export const TAKE_USAGE = 'take <owner/repo#n|KEY-n>';
export const HANDBACK_USAGE = 'handback <owner/repo#n|KEY-n> [--push | --discard] [--stage build|review|merge] [--summary <text>]';
export const TELL_USAGE = 'tell <owner/repo#n|KEY-n> --note <text> [--job <id>]';
export const RETRY_USAGE = 'retry <owner/repo#n|KEY-n> [--fresh] [--note <text>]';
export const GATE_USAGE = 'gate approve|reject <owner/repo#n|KEY-n> [--head <hash>] [--reason <text>]';
export const PLAN_USAGE = 'plan <owner/repo#n|KEY-n>';
export const CANCEL_USAGE = 'cancel <owner/repo#n|KEY-n> [--job <id>]';
export const BATCH_USAGE = 'batch [list] | batch start <owner/repo#n> <owner/repo#n>... | batch drop <owner/repo#n>';
export const USAGE = `usage: cedarloom.mts start [--debug] | stop | end | status [--full] | resources [--since <t>] | memory | list | poll | ${CAP_USAGE} | ${QUEUE_USAGE} | ${BATCH_USAGE} | ${MODEL_USAGE} | ${ATTENTION_USAGE} | ${TAKE_USAGE} | ${HANDBACK_USAGE} | ${TELL_USAGE} | ${RETRY_USAGE} | ${GATE_USAGE} | ${PLAN_USAGE} | ${CANCEL_USAGE} | logs [--since <t>] [--level <level>] [-n <lines>] | sensitive <json> | clones <json> | pages <json> | clean [--dry-run] | overview --since <t>`;

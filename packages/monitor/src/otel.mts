// The collector of the workers' OpenTelemetry events (monitor.otel, off by default; docs/monitor.md#telemetry): its config and whether it
// is there. The owner installs and runs it; workers send to it (packages/providers/src/session/otel.mts), and the usage scan reads the
// file it writes (scan/otel.mts).
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { OTEL_RECEIVER } from '@cedarloom/config/settings-monitor';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { executable } from '@cedarloom/shared/git';
import { stateFolder } from '@cedarloom/shared/state';

/** The collector's program and the version its config is written for, which docs/monitor.md and doctor name. */
export const COLLECTOR = { program: 'otelcol-contrib', version: '0.167.0' };
/** The collector's folder in the state folder, with its config and the events it stores. */
export const telemetryFolder = () => join(stateFolder(), 'otel');

// What is stored: these events with these attributes. Everything else is dropped, whatever a newer agent version adds: prompts,
// responses, tool input and output, commands, bodies, errors, the account's email and the host.
const EVENTS = ['api_request', 'plugin_loaded', 'skill_activated', 'hook_execution_complete', 'codex.api_request', 'codex.websocket_request', 'codex.turn_cost'];
const ATTRIBUTES = [
  'event.name', 'event.sequence', 'event.timestamp', 'session.id', 'conversation.id', 'model', 'cost_usd', 'usage.estimated_usd', 'duration_ms', 'total_duration_ms',
  'input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_creation_tokens', 'agent_id', 'agent.name', 'skill.name', 'plugin.name', 'mcp_server.name', 'mcp_tool.name',
];

/** The collector's config, as JSON, which is YAML too. days: how long a rotated file of events is kept (watch.logDays). An event a
 * processor cannot judge is dropped (error_mode propagate). Metrics are received, as the exporter would log errors else, and not stored. */
function collectorConfig(folder: string, days: number) {
  return {
    receivers: { otlp: { protocols: { http: { endpoint: OTEL_RECEIVER } } } },
    processors: {
      filter: { error_mode: 'propagate', logs: { log_record: [EVENTS.map((name) => `log.attributes["event.name"] != "${name}"`).join(' and ')] } },
      transform: { error_mode: 'propagate', log_statements: ['keep_keys(resource.attributes, [])', 'keep_keys(scope.attributes, [])', `keep_keys(log.attributes, [${ATTRIBUTES.map((key) => `"${key}"`).join(', ')}])`, 'set(log.body, "")'] },
    },
    exporters: { file: { path: join(folder, 'events.jsonl'), rotation: { max_megabytes: 10, max_days: days, max_backups: 100 } }, nop: {} },
    service: {
      telemetry: { metrics: { level: 'none' } },
      pipelines: { logs: { receivers: ['otlp'], processors: ['filter', 'transform'], exporters: ['file'] }, metrics: { receivers: ['otlp'], exporters: ['nop'] } },
    },
  };
}

/** Writes the collector's config into its folder and returns its path. */
export function writeCollectorConfig(days: number): string {
  const folder = telemetryFolder(), file = join(folder, 'collector.json');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  writeFileAtomic(file, `${JSON.stringify(collectorConfig(folder, days), null, 2)}\n`);
  return file;
}

/** The version of the collector on PATH: null without one, '' where it does not say. */
export function collectorVersion(): string | null {
  const program = executable(COLLECTOR.program);
  if (!program) return null;
  const run = spawnSync(program, ['--version'], { encoding: 'utf8', timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });
  return /\d+\.\d+\.\d+/.exec(run.stdout ?? '')?.[0] ?? '';
}

/** Whether something listens where the workers send their events. */
export const receiving = () => new Promise<boolean>((done) => {
  const [host, port] = OTEL_RECEIVER.split(':');
  const socket = connect({ host: host!, port: Number(port), timeout: 1000 });
  const end = (open: boolean) => { socket.destroy(); done(open); };
  socket.on('connect', () => end(true)).on('error', () => end(false)).on('timeout', () => end(false));
});

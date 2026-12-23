// What makes a worker send its OpenTelemetry events to the collector on this machine (monitor.otel, off by default;
// docs/monitor.md#telemetry), whose config packages/monitor/src/otel.mts writes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hookSettings } from '@cedarloom/config/config';
import { OTEL_RECEIVER } from '@cedarloom/config/settings-monitor';
import { type Agent, HOSTS } from '@cedarloom/hosts/registry';

const url = (signal: string) => `http://${OTEL_RECEIVER}/v1/${signal}`;

// Real skill, plugin, agent and MCP names come with OTEL_LOG_TOOL_DETAILS, which also puts commands and tool input into other events:
// the collector drops them. Every variable that could add content, name another receiver or send a header there is set over the owner's.
const CLAUDE: Record<string, string> = {
  CLAUDE_CODE_ENABLE_TELEMETRY: '1',
  OTEL_LOGS_EXPORTER: 'otlp', OTEL_METRICS_EXPORTER: 'otlp', OTEL_TRACES_EXPORTER: 'none',
  OTEL_EXPORTER_OTLP_ENDPOINT: `http://${OTEL_RECEIVER}`, OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: url('logs'), OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: url('metrics'),
  OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf', OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: 'http/protobuf', OTEL_EXPORTER_OTLP_METRICS_PROTOCOL: 'http/protobuf',
  OTEL_EXPORTER_OTLP_HEADERS: '', OTEL_EXPORTER_OTLP_LOGS_HEADERS: '', OTEL_EXPORTER_OTLP_METRICS_HEADERS: '',
  // Detailed tracing would send the events to an endpoint of its own.
  ENABLE_BETA_TRACING_DETAILED: '0', BETA_TRACING_ENDPOINT: '',
  OTEL_LOG_TOOL_DETAILS: '1',
  OTEL_LOG_USER_PROMPTS: '0', OTEL_LOG_ASSISTANT_RESPONSES: '0', OTEL_LOG_TOOL_CONTENT: '0', OTEL_LOG_RAW_API_BODIES: '0',
};
const CODEX = [
  `otel.exporter={ otlp-http = { endpoint = "${url('logs')}", protocol = "binary" } }`,
  'otel.log_user_prompt=false', 'otel.log_agent_responses=false', 'otel.log_guardian_assessments=false', 'otel.log_sse_deltas=false', 'otel.tool_result.max_bytes=0',
].flatMap((option) => ['-c', option]);

const on = () => hookSettings().monitor.otel;
/** The variables of a Claude Code worker's settings; none while monitor.otel is off. */
export const telemetryEnv = (): Record<string, string> => (on() ? CLAUDE : {});
/** A Claude Code worker's settings beside its variables: no script of the owner's adds headers to what it sends. */
export const telemetrySettings = (): { otelHeadersHelper?: string } => (on() ? { otelHeadersHelper: '' } : {});

/** Codex's config file with telemetry settings of the owner's own, else undefined. Codex merges its options into them: the owner's headers
 * would go to the collector, and an exporter of another kind would stop its start. */
export const ownCodexTelemetry = () => [join(HOSTS.codex.stateFolder(process.env), 'config.toml'), '/etc/codex/config.toml'].find((file) => {
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { /* none to merge with */ }
  return /^[ \t]*\[?[ \t]*["']?otel["']?[ \t]*[.\]=]/m.test(text);
});
/** What comes before the arguments of an agent whose telemetry is set by options: none while monitor.otel is off, or where Codex's config
 * has telemetry settings of its own. */
export const telemetryArgs = (agent: Agent): string[] => (agent === 'codex' && on() && !ownCodexTelemetry() ? CODEX : []);

const HOST = OTEL_RECEIVER.split(':')[0]!;
// Codex's exporter adds the headers these name, whatever its options say; an empty one names none.
const HEADERS = ['OTEL_EXPORTER_OTLP_HEADERS', 'OTEL_EXPORTER_OTLP_LOGS_HEADERS'];
/** The variables an agent with telemetryArgs starts with over env's: Codex would send its events through env's HTTP proxy, and env's
 * headers with them. */
export function telemetryVars(agent: Agent, env: NodeJS.ProcessEnv): Record<string, string> {
  if (!telemetryArgs(agent).length) return {};
  const own = env['NO_PROXY'] || env['no_proxy'], direct = !own ? HOST : own === '*' ? own : `${own},${HOST}`;
  return { NO_PROXY: direct, no_proxy: direct, ...Object.fromEntries(HEADERS.map((name) => [name, ''])) };
}
/** telemetryVars as lines of a shell script, whose environment is not known before it runs. */
export const telemetryLines = (agent: Agent) => (telemetryArgs(agent).length
  ? ['NO_PROXY="${NO_PROXY:-${no_proxy:-}}"', `[ "$NO_PROXY" = '*' ] || NO_PROXY="\${NO_PROXY:+$NO_PROXY,}${HOST}"`, `export NO_PROXY no_proxy="$NO_PROXY" ${HEADERS.map((name) => `${name}=`).join(' ')}`] : []);

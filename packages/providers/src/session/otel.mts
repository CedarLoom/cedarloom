// What makes a worker send its OpenTelemetry events to the collector on this machine (monitor.otel, off by default;
// docs/monitor.md#telemetry), whose config packages/monitor/src/otel.mts writes.
import { hookSettings } from '@cedarloom/config/config';
import { OTEL_RECEIVER } from '@cedarloom/config/settings-monitor';
import type { Agent } from '@cedarloom/hosts/registry';

const url = (signal: string) => `http://${OTEL_RECEIVER}/v1/${signal}`;

// Real skill, plugin, agent and MCP names come with OTEL_LOG_TOOL_DETAILS, which also puts commands and tool input into other events:
// the collector drops them. Every variable that could add content, name another receiver or send a header there is set over the owner's.
const CLAUDE: Record<string, string> = {
  CLAUDE_CODE_ENABLE_TELEMETRY: '1',
  OTEL_LOGS_EXPORTER: 'otlp', OTEL_METRICS_EXPORTER: 'otlp', OTEL_TRACES_EXPORTER: 'none',
  OTEL_EXPORTER_OTLP_ENDPOINT: `http://${OTEL_RECEIVER}`, OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: url('logs'), OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: url('metrics'),
  OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf', OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: 'http/protobuf', OTEL_EXPORTER_OTLP_METRICS_PROTOCOL: 'http/protobuf',
  OTEL_EXPORTER_OTLP_HEADERS: '', OTEL_EXPORTER_OTLP_LOGS_HEADERS: '', OTEL_EXPORTER_OTLP_METRICS_HEADERS: '',
  OTEL_LOG_TOOL_DETAILS: '1',
  OTEL_LOG_USER_PROMPTS: '0', OTEL_LOG_ASSISTANT_RESPONSES: '0', OTEL_LOG_TOOL_CONTENT: '0', OTEL_LOG_RAW_API_BODIES: '0',
};
const CODEX = [
  `otel.exporter={ otlp-http = { endpoint = "${url('logs')}", protocol = "binary" } }`,
  'otel.log_user_prompt=false', 'otel.log_agent_responses=false', 'otel.log_guardian_assessments=false', 'otel.log_sse_deltas=false',
].flatMap((option) => ['-c', option]);

const on = () => hookSettings().monitor.otel;
/** The variables of a Claude Code worker's settings; none while monitor.otel is off. */
export const telemetryEnv = (): Record<string, string> => (on() ? CLAUDE : {});
/** What comes before the arguments of an agent whose telemetry is set by options; none while monitor.otel is off. */
const ARGS: Partial<Record<Agent, string[]>> = { codex: CODEX };
export const telemetryArgs = (agent: Agent): string[] => (ARGS[agent] && on() ? ARGS[agent] : []);

// The collector of the workers' telemetry, while monitor.otel is on: installed, at the version its config is written for, and running.
import { OTEL_RECEIVER } from '@cedarloom/config/settings-monitor';
import { COLLECTOR, collectorVersion, receiving, writeCollectorConfig } from '@cedarloom/monitor/otel';
import { ownCodexTelemetry } from '@cedarloom/providers/session/otel';
import { type Check, type CheckModule, line } from '../doctor.mts';
import { quoted } from '../values.mts';

export default {
  order: 115,
  async run({ resolved }) {
    const config = await resolved() as { monitor?: { otel?: boolean }; watch: { logDays?: number } } | undefined;
    if (config?.monitor?.otel !== true) return [];
    const { program, version } = COLLECTOR;
    const have = collectorVersion();
    const codex = ownCodexTelemetry();
    const own: Check[] = codex ? [{ id: 'otel', status: 'warn', text: `telemetry: Codex workers send none, as ${codex} has otel settings of your own, which Codex would mix with the collector's` }] : [];
    if (have === null) return [...own, line('otel', false, `telemetry: monitor.otel is on and ${program} is not on PATH, so the workers' telemetry is lost: install version ${version}`)];
    const start = `start it with ${program} --config ${quoted(writeCollectorConfig(config.watch.logDays!))}`;
    if (have !== version) return [...own, { id: 'otel', status: 'warn', text: `telemetry: ${program} is at version ${have || 'unknown'}, and its config is written for ${version}: install that version, then ${start}` }];
    return [...own, await receiving() ? line('otel', true, `telemetry: ${program} ${version} is installed, and a program listens on ${OTEL_RECEIVER}`) : { id: 'otel', status: 'warn', text: `telemetry: ${program} ${version} does not run, so the workers' telemetry is lost: ${start}` }];
  },
} satisfies CheckModule;

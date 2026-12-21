import type { AnyRouter } from '@tanstack/react-router';
import type { Api } from './api.ts';
import type { components } from './openapi.d.ts';

/**
 * Tells the server how long each view took to render, from its navigation to the frame after it resolved, and each error
 * the page throws. The view is its route's pattern, so no value of a path leaves the page. A failed report is dropped: it
 * must not raise the errors it reports.
 */
// Server limits of a report, which a longer value would fail with a 400.
const VIEW = 100;
const MESSAGE = 1000;
const MAX_MS = 3_600_000;
// The errors of one page load that are sent: a loop that throws on every frame fills no file.
const ERRORS = 10;

// From the start of the page until the first view resolves, which includes the wait for the session, then from each navigation; kept across a renewed session.
let began = 0;
let first = true;
// The distinct errors sent, which a renewed session does not reset.
const sent = new Set<string>();

export const reportMetrics = (client: Api, router: AnyRouter): (() => void) => {
  const send = (body: components['schemas']['ClientMeasureInput']): void =>
    void client.POST('/api/metrics', { body }).catch(() => undefined);
  const render = (): void => {
    const view = (router.state.matches.at(-1)?.routeId ?? '').slice(0, VIEW);
    // Its navigation's start, which one that begins before the frame must not replace.
    const started = began;
    requestAnimationFrame(() =>
      send({ kind: 'render', view, ms: Math.min(MAX_MS, Math.round(performance.now() - started)) }),
    );
  };
  const error = (text: string): void => {
    const message = text.slice(0, MESSAGE);
    if (sent.size >= ERRORS || sent.has(message)) return;
    sent.add(message);
    send({ kind: 'error', message });
  };
  const stops = [
    router.subscribe('onBeforeNavigate', () => {
      began = performance.now();
    }),
    router.subscribe('onResolved', render),
  ];
  // The first view resolved before the session opened and this started.
  if (first && router.state.status === 'idle') render();
  first = false;
  const onError = (event: ErrorEvent): void => error(event.message);
  const onRejection = (event: PromiseRejectionEvent): void => error(String(event.reason));
  addEventListener('error', onError);
  addEventListener('unhandledrejection', onRejection);
  return () => {
    for (const stop of stops) stop();
    removeEventListener('error', onError);
    removeEventListener('unhandledrejection', onRejection);
  };
};

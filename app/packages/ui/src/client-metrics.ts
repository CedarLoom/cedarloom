import type { AnyRouter } from '@tanstack/react-router';
import type { Api } from './api.ts';
import type { components } from './openapi.d.ts';

/**
 * Tells the server how long each view took to render, from its navigation to the frame after it resolved, and each error
 * the page throws. The view is its route's pattern, so no value of a path leaves the page. A failed report is dropped: it
 * must not raise the errors it reports.
 */
export const reportMetrics = (client: Api, router: AnyRouter): (() => void) => {
  let began = performance.now();
  const send = (body: components['schemas']['ClientMeasureInput']): void =>
    void client.POST('/api/metrics', { body }).catch(() => undefined);
  const stops = [
    router.subscribe('onBeforeNavigate', () => {
      began = performance.now();
    }),
    router.subscribe('onResolved', () => {
      const view = router.state.matches.at(-1)?.routeId ?? '';
      requestAnimationFrame(() => send({ kind: 'render', view, ms: Math.round(performance.now() - began) }));
    }),
  ];
  const onError = (event: ErrorEvent): void => send({ kind: 'error', message: event.message });
  const onRejection = (event: PromiseRejectionEvent): void => send({ kind: 'error', message: String(event.reason) });
  addEventListener('error', onError);
  addEventListener('unhandledrejection', onRejection);
  return () => {
    for (const stop of stops) stop();
    removeEventListener('error', onError);
    removeEventListener('unhandledrejection', onRejection);
  };
};

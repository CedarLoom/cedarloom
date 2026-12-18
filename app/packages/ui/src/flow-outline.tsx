import { useEffect, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { Viewport } from '@xyflow/react';
import type { StepCardNode } from './flow-card.tsx';
import { text } from './message.ts';

/** Where the sticky top bar ends. */
const BAR_BOTTOM = 56;

/** The id of the step nearest the middle of the part of the window below the top bar: the step in view. */
const useStepInView = (nodes: readonly StepCardNode[], box: RefObject<HTMLElement | null>, view: Viewport) => {
  const [seen, setSeen] = useState<string | undefined>(undefined);
  useEffect(() => {
    const update = (): void => {
      const top = (box.current?.getBoundingClientRect().top ?? 0) + view.y;
      const middle = (BAR_BOTTOM + window.innerHeight) / 2;
      const away = (n: StepCardNode): number =>
        Math.abs(top + (n.position.y + (n.height ?? 0) / 2) * view.zoom - middle);
      setSeen(
        nodes.reduce<StepCardNode | undefined>(
          (best, n) => (best === undefined || away(n) < away(best) ? n : best),
          undefined,
        )?.id,
      );
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [nodes, box, view.y, view.zoom]);
  return seen;
};

interface OutlineProps {
  nodes: readonly StepCardNode[];
  box: RefObject<HTMLElement | null>;
  view: Viewport;
  selectedId: string | undefined;
  onPick: (stepId: string) => void;
}

/**
 * The steps in reading order with their state (live runs, an invalid step); a click selects a step and scrolls the page
 * to it, and the step in view is marked.
 */
export const FlowOutline = ({ nodes, box, view, selectedId, onPick }: OutlineProps): ReactNode => {
  const seen = useStepInView(nodes, box, view);
  const goTo = (id: string): void => {
    onPick(id);
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.current
      ?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`)
      ?.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  };
  return (
    <nav className="flows-outline" aria-label={text('ui.flows.canvas.outline')}>
      <ol>
        {nodes.map(({ id, data }) => (
          <li key={id}>
            <button
              type="button"
              className="flows-outline-step"
              data-seen={String(id === seen)}
              data-selected={String(id === selectedId)}
              data-invalid={String(data.invalid)}
              aria-current={id === seen ? 'step' : undefined}
              onClick={() => goTo(id)}
            >
              <span className="flows-outline-id">{id}</span>
              <span className="flows-outline-state">
                {data.runCount > 0 && (
                  <span className="flows-card-runs" title={text('ui.flows.active-runs')}>
                    {data.runCount}
                  </span>
                )}
                {data.invalid && <span className="flows-outline-invalid">{text('ui.flows.outline.invalid')}</span>}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
};

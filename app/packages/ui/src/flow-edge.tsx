import { BaseEdge, type Edge, EdgeLabelRenderer, type EdgeProps } from '@xyflow/react';
import type { ReactNode } from 'react';
import type { PlacedEdge } from './flow-layout.ts';

export type LaneEdgeData = { placed: PlacedEdge; faded: boolean };

/** A line along the points its layout gave it, with its words beside it. */
export const LaneEdge = ({ id, data, markerEnd }: EdgeProps<Edge<LaneEdgeData, 'lane'>>): ReactNode => {
  if (data === undefined) return null;
  const { points, label, route } = data.placed;
  return (
    <>
      <BaseEdge
        id={id}
        path={`M${points.map((at) => at.join(' ')).join('L')}`}
        interactionWidth={12}
        {...(markerEnd !== undefined && { markerEnd })}
      />
      {label !== null && (
        <EdgeLabelRenderer>
          <span
            className="flows-edge-words"
            data-route={route}
            data-faded={String(data.faded)}
            title={label.text}
            style={{ left: label.x, top: label.y, width: label.width }}
          >
            <span>{label.text}</span>
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  );
};

import './stop-slider.css';
import { Box } from '@mantine/core';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from 'react';

/** A value to pick, and whether it cannot be, which the row says why. */
export interface Stop {
  value: string;
  label: string;
  refused?: boolean;
  /** What the stop does, as its tooltip. */
  hint?: string;
  /** The id of what says it. */
  describedBy?: string;
}

interface StopsProps {
  /** The ids of the heading that names the stops, and of what says what the one in force does. */
  headedBy: string;
  describedBy?: string | undefined;
  stops: readonly Stop[];
  /** The value in force, null for one that no stop has. */
  value: string | null;
  /** The value that is asked about, while `value` stays chosen. */
  asked?: string | null;
  disabled: boolean;
  /** Runs for the value in force too, which takes a question back. */
  pick: (value: string) => void;
}

interface RadiosProps extends Pick<StopsProps, 'stops' | 'value' | 'disabled' | 'pick'> {
  name: string;
  /** The value that is previewed or asked about. */
  shown: string | null;
  isIn?: (at: number) => boolean;
  /** Whether the arrow keys only move and Enter or Space picks, as where a pick is saved at once. */
  byHand?: boolean;
}

const STEPS: Partial<Record<string, number>> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

// Native radio buttons pick as the arrow keys move; these move only.
const moveOnly = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
  // With a modifier it is the browser's, as Alt and the arrow to the left go back.
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const radio = event.currentTarget;
  if (event.key === 'Enter') {
    event.preventDefault();
    if (!event.repeat) radio.click();
    return;
  }
  const step = STEPS[event.key];
  if (step === undefined) return;
  event.preventDefault();
  const radios = [...(radio.closest('[role="radiogroup"]')?.querySelectorAll<HTMLInputElement>('input:enabled') ?? [])];
  radios[(radios.indexOf(radio) + step + radios.length) % radios.length]?.focus();
};

// The stops as native radio buttons, so the arrow keys pick the next one.
const Radios = ({ name, stops, value, shown, disabled, pick, isIn = () => false, byHand }: RadiosProps): ReactNode =>
  stops.map(({ value: one, label, refused = false, hint, describedBy }, at) => (
    <label
      key={one}
      className="stop"
      title={hint}
      data-in={isIn(at) || undefined}
      data-shown={(one === shown && one !== value) || undefined}
    >
      <input
        type="radio"
        name={name}
        value={one}
        checked={one === value}
        disabled={disabled || refused}
        data-refused={refused || undefined}
        onChange={(event) => {
          // Not every browser focuses a radio button that is clicked, and the focus comes back to where a question began.
          event.currentTarget.focus();
          pick(one);
        }}
        onClick={() => one === value && pick(one)}
        onKeyDown={byHand ? moveOnly : undefined}
        aria-describedby={describedBy}
      />
      <i aria-hidden />
      <span>{label}</span>
    </label>
  ));

// The stop that can be picked and lies nearest to `x`.
const nearest = (track: Element, x: number): HTMLInputElement | undefined => {
  const away = (radio: Element): number => {
    const { left, width } = radio.getBoundingClientRect();
    return Math.abs(left + width / 2 - x);
  };
  return [...track.querySelectorAll<HTMLInputElement>('input:enabled')].toSorted((a, b) => away(a) - away(b))[0];
};

// So far a press may move and still be a tap.
const TAP = 6;

// Runs `giveUp` on Escape while a drag runs; a question that is open meanwhile stays.
const useEscape = (isDragging: boolean, giveUp: () => void): void => {
  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    giveUp();
  });
  useEffect(() => {
    if (!isDragging) return undefined;
    const listen = (event: KeyboardEvent): void => onEscape(event);
    document.addEventListener('keydown', listen, { capture: true });
    return () => document.removeEventListener('keydown', listen, { capture: true });
  }, [isDragging]);
};

// A drag over the track: it previews the nearest stop and picks it as it ends. Escape, or a scroll that takes the pointer, gives it up.
const useDrag = (pick: (value: string) => void) => {
  const [preview, setPreview] = useState<string | null>(null);
  const press = useRef<{ x: number; id: number } | null>(null);
  const isDrag = useRef(false);
  const giveUp = (): void => {
    press.current = null;
    setPreview(null);
  };
  useEscape(preview !== null, giveUp);
  return {
    preview,
    handlers: {
      onPointerDown: ({ button, isPrimary, clientX, pointerId }: PointerEvent) => {
        // A second finger leaves the drag of the first alone.
        if (!isPrimary) return;
        giveUp();
        isDrag.current = false;
        if (button === 0) press.current = { x: clientX, id: pointerId };
      },
      onPointerMove: ({ currentTarget, clientX, pointerId, buttons }: PointerEvent) => {
        if (press.current?.id !== pointerId) return;
        // Let go elsewhere before it was a drag.
        if (buttons === 0) giveUp();
        else if (isDrag.current || Math.abs(clientX - press.current.x) >= TAP) {
          if (!isDrag.current) currentTarget.setPointerCapture(pointerId);
          isDrag.current = true;
          setPreview(nearest(currentTarget, clientX)?.value ?? null);
        }
      },
      onPointerUp: ({ currentTarget, clientX, pointerId }: PointerEvent) => {
        if (press.current?.id !== pointerId) return;
        giveUp();
        const stop = isDrag.current ? nearest(currentTarget, clientX) : undefined;
        if (stop === undefined) return;
        stop.focus();
        pick(stop.value);
      },
      onPointerCancel: ({ pointerId }: PointerEvent) => {
        if (press.current?.id === pointerId) giveUp();
      },
      // The click that ends a drag picks nothing; one of a key has no detail.
      onClickCapture: (event: MouseEvent) => {
        if (!isDrag.current || event.detail === 0) return;
        event.preventDefault();
        event.stopPropagation();
      },
    },
  };
};

/**
 * Stops in an order on a track, filled from the left up to the value in force, or for `startsAt` from it up to the stop before the last,
 * which is for never. The values `apart` that have no place in it are buttons below.
 */
export const StopSlider = ({
  headedBy,
  describedBy,
  stops,
  apart = [],
  startsAt = false,
  byHand = false,
  value,
  asked = null,
  disabled,
  pick,
}: StopsProps & { apart?: readonly Stop[]; startsAt?: boolean; byHand?: boolean }): ReactNode => {
  const name = useId();
  const { preview, handlers } = useDrag(pick);
  const at = stops.findIndex((stop) => stop.value === value);
  const [first, last] = startsAt ? [at, at === -1 ? at : stops.length - 2] : [0, at];
  const radios = { name, value, shown: preview ?? asked, disabled, pick, byHand };
  return (
    <div className="stop-slider" role="radiogroup" aria-labelledby={headedBy} aria-describedby={describedBy}>
      <Box
        className="stop-track"
        __vars={{
          '--stops': String(stops.length),
          '--first': String(Math.max(first, 0)),
          '--filled': String(Math.max(last - first, 0)),
        }}
        {...(!disabled && handlers)}
      >
        <Radios {...radios} stops={stops} isIn={(one) => one >= Math.max(first, startsAt ? 0 : 1) && one <= last} />
      </Box>
      {apart.length > 0 && (
        <div className="stop-buttons">
          <Radios {...radios} stops={apart} />
        </div>
      )}
    </div>
  );
};

/** A few answers side by side as buttons, one of them in force. */
export const StopButtons = ({
  headedBy,
  describedBy,
  stops,
  value,
  asked = null,
  disabled,
  pick,
}: StopsProps): ReactNode => {
  const name = useId();
  return (
    <div role="radiogroup" aria-labelledby={headedBy} aria-describedby={describedBy}>
      <div className="stop-buttons">
        <Radios {...{ name, stops, value, disabled, pick }} shown={asked} />
      </div>
    </div>
  );
};

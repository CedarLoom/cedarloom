import { ActionIcon, Button, Group, Popover, Tooltip } from '@mantine/core';
import { useReactFlow, type Viewport } from '@xyflow/react';
import {
  Bot,
  Flag,
  GitMerge,
  Expand,
  Keyboard,
  Maximize,
  Minimize,
  Network,
  Redo2,
  RotateCcw,
  ScrollText,
  ShieldCheck,
  Split,
  SquareTerminal,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { DraftCheck } from './flow-check.ts';
import { GROUP_LABELS, kindLabel, STEP_GROUPS, type STEP_KINDS } from './flow-draft.ts';
import { text } from './message.ts';
import type { MessagePlaceholders } from './messages/catalog.ts';

/** The drag data type a palette entry carries: the kind of the step it adds. */
export const PALETTE_TYPE = 'application/x-cedarloom-step-kind';

/** The fit-to-view options of the control bar. */
export const FIT = { padding: 0.08, maxZoom: 1, duration: 200 } as const;
const STEP = { duration: 200 } as const;

/** Undo and redo of the draft, for the control bar. */
export interface HistoryControls {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}

const KIND_ICON: Record<(typeof STEP_KINDS)[number], ReactNode> = {
  skill: <Bot size={14} />,
  instruction: <ScrollText size={14} />,
  script: <SquareTerminal size={14} />,
  gate: <ShieldCheck size={14} />,
  end: <Flag size={14} />,
  parallel: <Split size={14} />,
  fanOut: <Network size={14} />,
  merge: <GitMerge size={14} />,
};

const SHORTCUTS: readonly [string, keyof MessagePlaceholders][] = [
  ['Tab', 'ui.flows.keys.tab'],
  ['Enter', 'ui.flows.keys.select'],
  ['← ↑ → ↓', 'ui.flows.keys.move'],
  ['F2', 'ui.flows.keys.rename'],
  ['Delete', 'ui.flows.keys.delete'],
  ['Escape', 'ui.flows.keys.escape'],
  ['Ctrl/Cmd Z', 'ui.flows.keys.undo'],
  ['Shift Ctrl/Cmd Z', 'ui.flows.keys.redo'],
  ['Enter', 'ui.flows.keys.palette'],
];

const ShortcutsHelp = (): ReactNode => (
  <Popover position="bottom-start" withArrow shadow="md">
    <Popover.Target>
      <Tooltip label={text('ui.flows.keys.title')} withArrow>
        <ActionIcon variant="default" size="lg" aria-label={text('ui.flows.keys.title')}>
          <Keyboard size={16} />
        </ActionIcon>
      </Tooltip>
    </Popover.Target>
    <Popover.Dropdown>
      <dl className="flows-keys" aria-label={text('ui.flows.keys.title')}>
        {SHORTCUTS.map(([keys, does]) => (
          <div key={does}>
            <dt>
              <kbd>{keys}</kbd>
            </dt>
            <dd>{text(does)}</dd>
          </div>
        ))}
      </dl>
    </Popover.Dropdown>
  </Popover>
);

/** The message of each state of the live check. */
export const CHECK_LABEL: Record<DraftCheck['state'], keyof MessagePlaceholders> = {
  idle: 'ui.flows.check.idle',
  checking: 'ui.flows.check.checking',
  valid: 'ui.flows.check.valid',
  invalid: 'ui.flows.check.invalid',
};

// The live check of the draft, in a slot of fixed width; an error on a step selects that step.
const CheckStatus = ({ check, onPick }: { check: DraftCheck; onPick: (id: string) => void }): ReactNode => {
  // The CLI stops at the first error it finds, so an invalid draft has one.
  const label = text(CHECK_LABEL[check.state], { count: 1 });
  const message = check.state === 'invalid' ? check.message : label;
  const step = check.state === 'invalid' ? check.step : undefined;
  return (
    <Tooltip label={message} withArrow multiline maw={360} disabled={check.state !== 'invalid'}>
      <Button
        size="compact-sm"
        variant="subtle"
        color="gray"
        className="flows-check"
        data-state={check.state}
        aria-live="polite"
        onClick={() => step !== undefined && onPick(step)}
      >
        {label}
        {check.state === 'invalid' && step === undefined && <span className="flows-check-text">{message}</span>}
      </Button>
    </Tooltip>
  );
};

const PaletteEntry = ({
  kind,
  onAdd,
}: {
  kind: (typeof STEP_KINDS)[number];
  onAdd: (kind: string) => void;
}): ReactNode => (
  // A div: Firefox starts no drag from a button.
  <div
    role="button"
    tabIndex={0}
    draggable
    className="flows-palette-entry"
    aria-label={text('ui.flows.palette.add', { kind: kindLabel(kind) })}
    onDragStart={(e) => {
      e.dataTransfer.setData(PALETTE_TYPE, kind);
      e.dataTransfer.effectAllowed = 'copy';
    }}
    onClick={() => onAdd(kind)}
    onKeyDown={(e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      onAdd(kind);
    }}
  >
    {KIND_ICON[kind]}
    <span>{kindLabel(kind)}</span>
  </div>
);

export interface ControlBarProps {
  editable: boolean;
  history: HistoryControls;
  check: DraftCheck;
  onPick: (id: string) => void;
  onAdd: (kind: string) => void;
  onResetLayout: () => void;
  full: boolean;
  onFull: (full: boolean) => void;
  opening: () => Viewport;
}

const iconButton = (label: string, icon: ReactNode, run: () => void, disabled = false): ReactNode => (
  <Tooltip key={label} label={label} withArrow>
    <ActionIcon variant="default" size="lg" aria-label={label} disabled={disabled} onClick={run}>
      {icon}
    </ActionIcon>
  </Tooltip>
);

// One button for both states, so it keeps its focus when it turns into Exit full screen.
const FullScreenButton = ({ full, onFull }: { full: boolean; onFull: (full: boolean) => void }): ReactNode => {
  const label = text(full ? 'ui.flows.canvas.exit-full-screen' : 'ui.flows.canvas.full-screen');
  return (
    <Tooltip label={label} withArrow>
      <ActionIcon variant="default" size="lg" aria-label={label} onClick={() => onFull(!full)}>
        {full ? <Minimize size={16} /> : <Expand size={16} />}
      </ActionIcon>
    </Tooltip>
  );
};

/**
 * The diagram's controls, in the sticky sidebar: Full screen, reset layout and the shortcuts; on an editable draft also
 * undo and redo, the live check and a palette of step kinds to drag onto the canvas or add with Enter. Full screen
 * adds zoom and fit.
 */
export const ControlBar = (p: ControlBarProps): ReactNode => {
  const flow = useReactFlow();
  const reset = (): void => {
    p.onResetLayout();
    void flow.setViewport(p.opening(), STEP);
  };
  return (
    <div className="flows-controls">
      <Group gap="xs" wrap="wrap">
        <ActionIcon.Group aria-label={text('ui.flows.canvas.controls')}>
          <FullScreenButton full={p.full} onFull={p.onFull} />
          {p.full && [
            iconButton(text('ui.flows.canvas.zoom-out'), <ZoomOut size={16} />, () => void flow.zoomOut(STEP)),
            iconButton(text('ui.flows.canvas.zoom-in'), <ZoomIn size={16} />, () => void flow.zoomIn(STEP)),
            iconButton(text('ui.flows.canvas.fit'), <Maximize size={16} />, () => void flow.fitView(FIT)),
          ]}
          {iconButton(text('ui.flows.canvas.reset-layout'), <RotateCcw size={16} />, reset)}
          {p.editable && [
            iconButton(text('ui.flows.canvas.undo'), <Undo2 size={16} />, p.history.onUndo, !p.history.canUndo),
            iconButton(text('ui.flows.canvas.redo'), <Redo2 size={16} />, p.history.onRedo, !p.history.canRedo),
          ]}
        </ActionIcon.Group>
        <ShortcutsHelp />
        {p.editable && <CheckStatus check={p.check} onPick={p.onPick} />}
      </Group>
      {p.editable && (
        <div className="flows-palette" role="group" aria-label={text('ui.flows.palette.label')}>
          {(['steps', 'control'] as const).map((group) => (
            <div key={group} className="flows-palette-group" role="group" aria-label={text(GROUP_LABELS[group])}>
              <span className="flows-palette-heading" aria-hidden="true">
                {text(GROUP_LABELS[group])}
              </span>
              {STEP_GROUPS[group].map((kind) => (
                <PaletteEntry key={kind} kind={kind} onAdd={p.onAdd} />
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

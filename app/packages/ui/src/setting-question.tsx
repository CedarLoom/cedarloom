import './setting-question.css';
import { isComment, type JsonValue, type SettingField, type SettingScope } from '@cedarloom/core';
import { Button, Group, Text } from '@mantine/core';
import { TriangleAlert } from 'lucide-react';
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { settingText, valueText } from './back-link.tsx';
import { focusedInPlace } from './load.tsx';
import { text } from './message.ts';
import type { Loosening } from './setting-rank.ts';
import { isInEntry } from './setting-rows.ts';
import { isObject } from '@cedarloom/core';

// What the bars at the window's top and bottom leave of it.
const roomIn = (window: Window): { top: number; bottom: number } => {
  const bar = (selector: string): DOMRect | undefined =>
    window.document.querySelector(selector)?.getBoundingClientRect();
  return { top: bar('.top-bar')?.bottom ?? 0, bottom: bar('.status-line')?.top ?? window.innerHeight };
};

interface Asked {
  title: string;
  /** What is changed to what, where the title does not say it. */
  values?: ReactNode;
  about: string;
  critical: boolean;
  /** Why the change cannot be made any more, null where it can. */
  problem?: string | null;
  confirmLabel: string;
  keepLabel: string;
  /** Whether the focus stays on the control, as the arrow keys may pick the next value there; the question is then read out. */
  staysOut?: boolean;
  confirm: () => void;
  keep: () => void;
  children?: ReactNode;
}

// Which side of its row has room for the box, below it first. Only where neither has does the page scroll to it.
const useSide = (box: RefObject<HTMLDivElement | null>): 'above' | 'below' => {
  const [side, setSide] = useState<'above' | 'below'>('below');
  useLayoutEffect(() => {
    const at = box.current?.closest('.asked-at')?.getBoundingClientRect();
    const own = box.current?.getBoundingClientRect();
    if (at === undefined || own === undefined) return;
    const { top, bottom } = roomIn(window);
    if (own.bottom > bottom && at.top - (own.bottom - at.bottom) >= top) setSide('above');
  }, [box]);
  // In braces: Chromium's scrollIntoView gives a promise, which an effect must not return.
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' });
  }, [box, side]);
  return side;
};

// Runs `keep` on Escape wherever the focus is, as it may stay on the control.
const useEscape = (keep: () => void): void => {
  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    keep();
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent): void => onEscape(event);
    document.addEventListener('keydown', listen);
    return () => document.removeEventListener('keydown', listen);
  }, []);
};

/**
 * The question before a change that lets more happen or weakens a protection. It floats below the `.asked-at` around it, above it
 * where only there is room, so it moves nothing. The focus starts on the button that keeps the value, and Escape keeps it too.
 */
export const SettingQuestion = ({
  title,
  values,
  about,
  critical,
  problem = null,
  confirmLabel,
  keepLabel,
  staysOut = false,
  confirm,
  keep,
  children,
}: Asked): ReactNode => {
  const box = useRef<HTMLDivElement>(null);
  const side = useSide(box);
  const words = useId();
  useEscape(keep);
  return (
    <div
      ref={box}
      className="setting-question"
      role="group"
      aria-label={text('ui.settings.ask.label')}
      aria-describedby={words}
      data-above={side === 'above' || undefined}
      data-critical={critical || undefined}
    >
      <div id={words} role={staysOut ? 'alert' : undefined}>
        <div className="setting-question-title">
          <TriangleAlert size={16} aria-hidden />
          <span>{title}</span>
        </div>
        {values}
        <Text size="sm" mt={4}>
          {problem ?? about}
        </Text>
      </div>
      {children}
      <Group gap="xs" justify="flex-end" mt="sm" className="setting-question-buttons">
        <Button ref={staysOut ? undefined : focusedInPlace} size="xs" variant="default" onClick={keep}>
          {keepLabel}
        </Button>
        <Button size="xs" color={critical ? 'red.9' : undefined} disabled={problem !== null} onClick={confirm}>
          {confirmLabel}
        </Button>
      </Group>
    </div>
  );
};

/** The value in force and, dashed, the one that is asked about; `from` is blank where only the new one is named. */
export const AskedValues = ({ from, to }: { from: string; to: readonly string[] }): ReactNode => (
  <Group gap="xs" mt={4} fz="sm">
    {from !== '' && (
      <>
        <span>{from}</span>
        <span aria-hidden>→</span>
      </>
    )}
    {to.map((value) => (
      <span key={value} className="asked-value">
        {value}
      </span>
    ))}
  </Group>
);

type Does = 'on' | 'off' | 'add' | 'remove' | 'set' | 'back' | 'change';

const isPlain = (value: JsonValue): value is string | number => typeof value === 'string' || typeof value === 'number';

// The items of a list and the entries of a map by their names; none for rows and fields, which have none.
const namesIn = (value: JsonValue, named: boolean): string[] => {
  if (Array.isArray(value)) return value.every(isPlain) ? value.map(valueText) : [];
  return named && isObject<JsonValue>(value) ? Object.keys(value).filter((key) => !isComment(key)) : [];
};

// What a change of a list or a map adds or takes out; a change of what it holds names nothing.
const itemsChange = (from: JsonValue, to: JsonValue, named: boolean): { does: Does; from: string; to: string[] } => {
  const [held, next] = [namesIn(from, named), namesIn(to, named)];
  const added = next.filter((name) => !held.includes(name));
  const gone = held.filter((name) => !next.includes(name));
  if (added.length > 0 && gone.length === 0) return { does: 'add', from: '', to: added };
  if (gone.length > 0 && added.length === 0) return { does: 'remove', from: '', to: gone };
  return { does: 'change', from: '', to: [] };
};

const isMany = (value: JsonValue): boolean => typeof value === 'object' && value !== null;

// The maps whose entries have names: what is watched.
const isMap = (path: readonly string[]): boolean => ['owners', 'repos'].includes(path.at(-1) ?? '');

// What a change of the setting at `path` from `from` to `to`, null for no value, does in words, and the two values as a reader reads them.
const changeOf = (
  path: readonly string[],
  from: JsonValue,
  to: JsonValue,
): { does: Does; from: string; to: string[] } => {
  if (typeof to === 'boolean') return { does: to ? 'on' : 'off', from: '', to: [] };
  if (to === null && !isMany(from)) return { does: 'back', from: '', to: [] };
  if (isMany(from) || (from === null && isMany(to))) return itemsChange(from, to, isMap(path));
  const word = (value: JsonValue): string => settingText(path.join('.'), value);
  if (isPlain(to)) return { does: 'set', from: isPlain(from) ? word(from) : '', to: [word(to)] };
  return { does: 'change', from: '', to: [] };
};

// Where a change holds: in the entry of a project or an organization, or in the config of `scope`.
const placeOf = (
  { path }: Pick<SettingField, 'path'>,
  scope: SettingScope,
): { place: SettingScope | 'entry'; of: string } => {
  if (!isInEntry(path)) return { place: scope, of: '' };
  return { place: 'entry', of: path[1] ?? '' };
};

// The longest value a button names.
const SHORT = 24;
/** A value as a button or a title names it, none for a long one. */
export const short = (value: string | undefined): string => (value === undefined || value.length > SHORT ? '' : value);

/** The words of the question before the setting `name` changes from `from` to `to` in `scope`. */
export const askedWords = (
  { name, path }: { name: string } & Pick<SettingField, 'path'>,
  scope: SettingScope,
  { from, to, loosens }: { from: JsonValue; to: JsonValue; loosens: Loosening },
): Pick<Asked, 'title' | 'about' | 'critical' | 'confirmLabel' | 'keepLabel'> & { from: string; to: string[] } => {
  const change = changeOf(path, from, to);
  const { does } = change;
  return {
    ...change,
    title: text('ui.settings.ask.title', { does, name, ...placeOf({ path }, scope) }),
    about: text('ui.settings.ask.about', { why: loosens.why, critical: String(loosens.critical) }),
    critical: loosens.critical,
    confirmLabel: text('ui.settings.ask.confirm', {
      does: does === 'set' && short(change.to[0]) === '' ? 'change' : does,
      value: short(change.to[0]),
    }),
    keepLabel: text('ui.settings.ask.keep', {
      does: does === 'set' && short(change.from) === '' ? 'change' : does,
      value: short(change.from),
    }),
  };
};

/** The question before a change of one setting, by its table of looser values. */
export const LooserQuestion = ({
  field,
  scope,
  asked,
  confirm,
  cancel,
  children,
}: {
  field: { name: string } & Pick<SettingField, 'path'>;
  scope: SettingScope;
  asked: { from: JsonValue; to: JsonValue; loosens: Loosening };
  confirm: () => void;
  cancel: () => void;
  children?: ReactNode;
}): ReactNode => {
  const { from, to, ...words } = askedWords(field, scope, asked);
  return (
    <SettingQuestion
      {...words}
      values={to.length > 0 && <AskedValues from={from} to={to} />}
      confirm={confirm}
      keep={cancel}
    >
      {children}
    </SettingQuestion>
  );
};

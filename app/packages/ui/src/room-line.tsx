import { Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { hostRoom } from './health-measures.ts';
import { text } from './message.ts';
import { numberText } from './task-format.ts';

/** The host's room in one line of fixed height, cut off where it does not fit and whole in its tooltip. */
export const RoomLine = ({ room }: { room: NonNullable<ReturnType<typeof hostRoom>> }): ReactNode => {
  const { other, ...counts } = room;
  const line = [
    text('ui.room', counts),
    ...(other ? [text('ui.room.other', { name: other.name, size: numberText(other.bytes / 2 ** 30) })] : []),
  ].join('. ');
  return (
    <Text fw={600} truncate="end" miw={0} title={line}>
      {line}
    </Text>
  );
};

// The events of an Orca item as `<orca> bot item show <item> --json` prints them, read by merge.mjs for the owner's yes and by catch-up.mjs for an owner word.
// An event is { id, kind, actor, data }: actor.kind is bot, owner or orca, and a bot's ask is a commented event with data.ask, which the owner answers with a commented event whose data.answers names the ask's id.

export type ItemEvent = { id: string; kind: string; actor: Record<string, unknown>; data: Record<string, unknown> };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// Every event of item, oldest first. read(args) runs Orca with args and gives what it printed, or throws. Orca prints a page of events and,
// while more follow, result.nextCursor, which --after takes; the last page has none, and its last event is the item's lastEventId.
// A page that is no such output, an event that is no object of that form, a cursor read before or a last event other than lastEventId throws: nothing is decided on a part of the item.
export function itemEvents(read: (args: string[]) => string, item: number): ItemEvent[] {
  const events: ItemEvent[] = [];
  const cursors = new Set<string>();
  let after: string | undefined;
  for (;;) {
    const page: unknown = JSON.parse(read(['bot', 'item', 'show', String(item), ...(after === undefined ? [] : ['--after', after]), '--json']));
    const result = isRecord(page) && page['ok'] === true ? page['result'] : undefined;
    const shown = isRecord(result) ? result['item'] : undefined;
    const listed = isRecord(result) ? result['events'] : undefined;
    if (!isRecord(result) || !isRecord(shown) || !Array.isArray(listed)) throw new Error(`orca printed no item ${item} with its events`);
    for (const event of listed as unknown[]) {
      const data = isRecord(event) ? event['data'] ?? {} : undefined;
      if (!isRecord(event) || typeof event['id'] !== 'string' || typeof event['kind'] !== 'string' || !isRecord(event['actor']) || !isRecord(data)) throw new Error(`item ${item} holds an event that is no { id, kind, actor, data }`);
      events.push({ id: event['id'], kind: event['kind'], actor: event['actor'], data });
    }
    const next = result['nextCursor'];
    if (next === undefined || next === null) {
      if (events.at(-1)?.id !== shown['lastEventId']) throw new Error(`the events read of item ${item} end before its last event`);
      return events;
    }
    if (typeof next !== 'string' || cursors.has(next)) throw new Error(`orca printed no next cursor of item ${item} that was not read before`);
    cursors.add(next);
    after = next;
  }
}

// The position of the newest ask a bot posted on the item, or -1: a newer ask replaces an older one that is still open, as Orca does.
export const newestAsk = (events: ItemEvent[]) => events.findLastIndex((e) => e.kind === 'commented' && e.actor['kind'] === 'bot' && e.data['ask'] !== undefined);

// Whether the owner's comments since the bot's last one hold a word a run acts on: after an owner-answer hold any word, else an answer to
// the newest ask, as merge.mjs waits on any other comment.
export function ownerWord(events: ItemEvent[], held: boolean): boolean {
  const since = events.slice(events.findLastIndex((e) => e.kind === 'commented' && e.actor['kind'] === 'bot') + 1).filter((e) => e.kind === 'commented' && e.actor['kind'] === 'owner');
  const ask = events[newestAsk(events)];
  return since.length > 0 && (held || since.some((e) => ask !== undefined && e.data['answers'] === ask.id));
}

// The tickets of the alerts the intake stored (intake.mts), filed by the watcher's poll without a model call. A ticket holds the alert's title
// and link, the outside line, by which its text starts nothing until its owner removes it, and a line for the watcher that names the alert
// and the delivery: by it a crash files no second ticket, and an alert whose ticket is open files none.
import { rmSync, writeFileSync } from 'node:fs';
import type { HookSource } from '@cedarloom/config/config';
import { numberFromUrl } from '@cedarloom/providers/tracker/issue';
import { authorLogin } from '@cedarloom/shared/precheck';
import { redactShapes } from '@cedarloom/shared/redact';
import { OUTSIDE_LINE } from '@cedarloom/shared/thread';
import { issueLoginAt } from './branch-rules.mts';
import { log, type Memory, message, note, readJson, trackerOf, writeJson } from './common.mts';
import { type Delivery, doneMarks, INTAKE, waiting } from './intake.mts';
import { isOwnAuthor } from './records/pull-request.mts';

// The deliveries one poll settles at most: a host limits what an account writes in a minute, and the rest wait for the next poll.
const PER_POLL = 20;

const MARK = /^<!-- cedarloom: alert ([0-9a-f]{64}) delivery ([0-9a-f]{64}) -->$/m;
const bodyOf = (sender: string, id: string, { at, link, alert }: Delivery) => [
  `An alert that \`${sender}\` sent at ${at}.`,
  ...(link === null ? [] : [`Link: <${redactShapes(link)}>`]),
  'CedarLoom starts no work on it until you read it and remove the last line of this text.',
  `<!-- cedarloom: alert ${alert} delivery ${id} -->\n${OUTSIDE_LINE}`,
].join('\n\n');
type Marked = { number: number; body: string };

// Files the stored deliveries, the oldest first. sources: the senders the user config names; a delivery of another one is dropped. One that
// fails stays for the next poll, as do the later ones of its repository.
export function fileAlerts(poll: Pick<Memory, 'seen' | 'logins'>, sources: Record<string, HookSource>, appBot: string | null | undefined, dir = INTAKE) {
  const marks = doneMarks(dir);
  const stored = waiting(dir).flatMap((w) => {
    const source = Object.hasOwn(sources, w.sender) ? sources[w.sender] : undefined;
    // One with a mark has its ticket: the watcher ended before it removed the file.
    if (source && !marks.has(w.mark)) return [{ ...w, repo: source.repo, delivery: readJson<Delivery>(w.file, { at: '', title: '', link: null, alert: '' }) }];
    rmSync(w.file, { force: true });
    if (!source) log(`intake: a delivery of ${w.sender} dropped, as the user config no longer names that sender`, 'warn');
    return [];
  }).sort((a, b) => a.delivery.at.localeCompare(b.delivery.at));
  const failed = new Set<string>(), open = new Map<string, Marked[]>();
  // A failed or skipped delivery takes no place of the poll's, or a repository that keeps refusing would hold back every later one.
  let settled = 0;
  for (const { file, sender, id, done, repo, delivery } of stored) {
    if (settled === PER_POLL) break;
    const home = repo.toLowerCase();
    if (failed.has(home)) continue;
    try {
      const tracker = trackerOf(repo);
      // Anyone may write the line in an issue of their own, which counts for nothing.
      const ours = ({ number }: Marked) => {
        const { author } = tracker.read(repo, number, false);
        if (appBot === undefined && authorLogin(author).endsWith('[bot]')) throw new Error(`a bot wrote #${number}, which names the alert, and the GitHub App bot login was not read`);
        return isOwnAuthor(author, issueLoginAt(repo, poll), appBot);
      };
      const marked = (issues: Marked[], group: 1 | 2, value: string) => issues.find((i) => MARK.exec(i.body)?.[group] === value && ours(i));
      const listed: Marked[] = open.get(home) ?? tracker.list(repo, { state: 'open', limit: 1000 });
      open.set(home, listed);
      // One whose filing a crash cut off may have its ticket, closed since.
      const has = marked(listed, 1, delivery.alert) ?? (delivery.filing && marked(tracker.list(repo, { state: 'all', limit: 100 }), 2, id));
      if (has) log(`${repo}#${has.number}: holds the alert ${sender} sent, so no other ticket is filed`);
      else {
        const body = bodyOf(sender, id, delivery);
        writeJson(file, { ...delivery, filing: true } satisfies Delivery);
        const url = tracker.create(repo, delivery.title, [], body), number = numberFromUrl(url, repo);
        if (number !== null) listed.push({ number, body });
        log(`${repo}${number === null ? '' : `#${number}`}: a ticket filed for an alert ${sender} sent`);
      }
      writeFileSync(done, '', { mode: 0o600 });
      rmSync(file, { force: true });
      poll.seen.delete(`${repo} alerts`);
      settled++;
    } catch (e) {
      failed.add(home);
      note(poll, `${repo} alerts`, `not filed as tickets, tried again next poll: ${message(e)}`, 'error');
    }
  }
}

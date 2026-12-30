import { expect, it, vi } from 'vitest';

it('writes a day of the records in the language, as that day west of UTC too', async () => {
  vi.stubEnv('TZ', 'America/Los_Angeles');
  vi.stubGlobal('navigator', { languages: ['de-DE'] });
  const { dayText, shortDayText } = await import('./task-format.ts');
  expect(dayText('2026-12-07')).toBe('07.12.2026');
  expect(shortDayText('2026-12-07')).toBe('7. Dez.');
  expect(shortDayText('2026-12-07 01:00')).toBe('7. Dez., 1:00');
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

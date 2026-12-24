#!/usr/bin/env node
// Prints the days left until the date in the setting `date`.
import { text } from 'node:stream/consumers';

// CedarLoom writes the settings to standard input, as one JSON object. A setting nobody has set is missing from it.
const { date } = JSON.parse(await text(process.stdin));

// Swedish writes a date as 2027-01-31, the form of the setting.
const today = new Date().toLocaleDateString('sv-SE');
const days = (Date.parse(date) - Date.parse(today)) / 86_400_000;

// No date, or one the calendar does not have.
const stat = Number.isNaN(days)
  ? { label: 'Days left', value: 'No date', detail: 'Set the date of this extension' }
  : { label: 'Days left', value: Math.max(0, days), detail: `until ${date}` };

// The answer is one JSON value on standard output, in the shape a `stat` view draws.
console.log(JSON.stringify({ stats: [stat] }));

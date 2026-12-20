// All dates are UTC calendar dates handled as 'YYYY-MM-DD' strings and integer
// arithmetic. No Date objects are used here, so the host timezone cannot leak in.
// ISO date strings also sort lexicographically in calendar order.

export type IsoDate = string;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const WINDOW_MONTHS = 6;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function format(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parts(date: IsoDate): [number, number, number] {
  return [Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10))];
}

/** Returns the date if it is a real calendar date in strict YYYY-MM-DD form, otherwise null. */
export function parseIsoDate(value: unknown): IsoDate | null {
  if (typeof value !== 'string') return null;
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > daysInMonth(year, month)) return null;
  return value;
}

export function monthKey(date: IsoDate): string {
  return date.slice(0, 7);
}

/** First day of the month that is `offset` months away from the month of `date`. */
function monthStart(date: IsoDate, offset: number): IsoDate {
  const [year, month] = parts(date);
  const index = year * 12 + (month - 1) + offset;
  return format(Math.floor(index / 12), (index % 12) + 1, 1);
}

export interface ScoringWindow {
  from: IsoDate;
  to: IsoDate;
  /** The six month keys ('YYYY-MM') in the window, oldest first. */
  months: string[];
}

/** Calendar month of `asOf` plus the five preceding months; `asOf` itself is included. */
export function scoringWindow(asOf: IsoDate): ScoringWindow {
  const months: string[] = [];
  for (let offset = -(WINDOW_MONTHS - 1); offset <= 0; offset++) {
    months.push(monthKey(monthStart(asOf, offset)));
  }
  return { from: monthStart(asOf, -(WINDOW_MONTHS - 1)), to: asOf, months };
}

export function nextDay(date: IsoDate): IsoDate {
  const [year, month, day] = parts(date);
  if (day < daysInMonth(year, month)) return format(year, month, day + 1);
  if (month < 12) return format(year, month + 1, 1);
  return format(year + 1, 1, 1);
}

/** Every calendar date from `from` to `to`, both inclusive. */
export function eachDay(from: IsoDate, to: IsoDate): IsoDate[] {
  const days: IsoDate[] = [];
  for (let day = from; day <= to; day = nextDay(day)) days.push(day);
  return days;
}

/** The only place that reads the clock; used for sync defaults, never for scoring. */
export function todayUtc(now: Date): IsoDate {
  return now.toISOString().slice(0, 10);
}

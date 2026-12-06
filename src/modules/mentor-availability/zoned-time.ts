export interface ZonedDateTime {
  readonly year: number;
  /** 1–12 */
  readonly month: number;
  readonly day: number;
  /** 0 = Sunday … 6 = Saturday */
  readonly dayOfWeek: number;
  /** Minutes after local midnight */
  readonly minuteOfDay: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const formatters = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      weekday: 'short',
      hour: 'numeric',
      minute: 'numeric',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    getFormatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** The wall-clock date and time of `instant` in `timeZone`. */
export function toZoned(instant: Date, timeZone: string): ZonedDateTime {
  const parts: Record<string, string> = {};
  for (const part of getFormatter(timeZone).formatToParts(instant)) {
    parts[part.type] = part.value;
  }
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    dayOfWeek: WEEKDAYS.indexOf(parts.weekday),
    minuteOfDay: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

function offsetMs(instant: Date, timeZone: string): number {
  const zoned = toZoned(instant, timeZone);
  const asUtc =
    Date.UTC(zoned.year, zoned.month - 1, zoned.day) +
    zoned.minuteOfDay * 60_000;
  const instantToMinute = Math.floor(instant.getTime() / 60_000) * 60_000;
  return asUtc - instantToMinute;
}

/**
 * The instant at which the wall clock in `timeZone` reads the given date and
 * minute of day. Minutes may run past midnight (e.g. 1440 is the next day).
 */
export function fromZoned(
  year: number,
  month: number,
  day: number,
  minuteOfDay: number,
  timeZone: string,
): Date {
  const wallAsUtc = Date.UTC(year, month - 1, day) + minuteOfDay * 60_000;
  // Re-check the offset at the first guess so DST changes resolve correctly.
  const guess = wallAsUtc - offsetMs(new Date(wallAsUtc), timeZone);
  return new Date(wallAsUtc - offsetMs(new Date(guess), timeZone));
}

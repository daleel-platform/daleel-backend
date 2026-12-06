import { describe, expect, it } from 'vitest';
import { fromZoned, isValidTimeZone, toZoned } from './zoned-time.js';

describe('zoned-time', () => {
  describe('isValidTimeZone', () => {
    it('accepts IANA timezones', () => {
      expect(isValidTimeZone('Africa/Cairo')).toBe(true);
      expect(isValidTimeZone('UTC')).toBe(true);
    });

    it('rejects unknown timezones', () => {
      expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);
    });
  });

  describe('toZoned', () => {
    it('returns the local date, weekday and minute of day', () => {
      expect(
        toZoned(new Date('2026-12-10T14:00:00.000Z'), 'Africa/Cairo'),
      ).toEqual({
        year: 2026,
        month: 12,
        day: 10,
        dayOfWeek: 4,
        minuteOfDay: 16 * 60,
      });
    });

    it('moves to the next local day when the offset crosses midnight', () => {
      const zoned = toZoned(
        new Date('2026-12-10T23:30:00.000Z'),
        'Africa/Cairo',
      );
      expect(zoned.day).toBe(11);
      expect(zoned.dayOfWeek).toBe(5);
      expect(zoned.minuteOfDay).toBe(90);
    });
  });

  describe('fromZoned', () => {
    it('converts local wall time to UTC', () => {
      expect(fromZoned(2026, 12, 10, 16 * 60, 'Africa/Cairo')).toEqual(
        new Date('2026-12-10T14:00:00.000Z'),
      );
    });

    it('follows daylight saving time', () => {
      expect(fromZoned(2026, 7, 1, 9 * 60, 'America/New_York')).toEqual(
        new Date('2026-07-01T13:00:00.000Z'),
      );
      expect(fromZoned(2026, 1, 15, 9 * 60, 'America/New_York')).toEqual(
        new Date('2026-01-15T14:00:00.000Z'),
      );
    });

    it('resolves times right after a DST change', () => {
      // New York moves to UTC-4 at 02:00 local on 8 March 2026.
      expect(fromZoned(2026, 3, 8, 3 * 60, 'America/New_York')).toEqual(
        new Date('2026-03-08T07:00:00.000Z'),
      );
    });

    it('rolls minutes past midnight into the next day', () => {
      expect(fromZoned(2026, 12, 10, 24 * 60, 'UTC')).toEqual(
        new Date('2026-12-11T00:00:00.000Z'),
      );
    });

    it('round-trips with toZoned', () => {
      const instant = new Date('2026-06-21T05:45:00.000Z');
      const local = toZoned(instant, 'Asia/Kolkata');
      expect(
        fromZoned(
          local.year,
          local.month,
          local.day,
          local.minuteOfDay,
          'Asia/Kolkata',
        ),
      ).toEqual(instant);
    });
  });
});

/** Session lengths a mentee can book, in minutes. */
export const SESSION_DURATIONS = [30, 60] as const;
export type SessionDuration = (typeof SESSION_DURATIONS)[number];

/** Bookable start times fall on this grid, measured from each window's start. */
export const SLOT_STEP_MINUTES = 30;

/** A slot cannot be requested less than this long before it starts. */
export const MIN_BOOKING_NOTICE_HOURS = 12;

/** A slot cannot be requested further ahead than this. */
export const MAX_BOOKING_DAYS_AHEAD = 60;

/** Free time kept before and after every pending or confirmed session. */
export const SESSION_BUFFER_MINUTES = 15;

/**
 * Cancelling, confirming and declining close this long before the start;
 * unanswered requests expire at the same moment.
 */
export const SESSION_CUTOFF_HOURS = 2;

/** Longest range one slots request may cover. */
export const MAX_SLOTS_RANGE_DAYS = 31;

export const MINUTES_PER_DAY = 24 * 60;

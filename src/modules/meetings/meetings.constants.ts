export const MEETING_EARLY_JOIN_MINUTES = 30;
export const MEETING_LATE_GRACE_MINUTES = 60;
export const AD_HOC_TOKEN_TTL_SECONDS = 4 * 60 * 60;
export const MIN_TOKEN_TTL_SECONDS = 60;
export const MEETING_MAX_PARTICIPANTS = 2;

export const MEETING_PARTICIPANT_SELECT = {
  id: true,
  name: true,
  avatarUrl: true,
} as const;

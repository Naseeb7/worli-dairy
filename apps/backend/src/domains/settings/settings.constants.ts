export const DEFAULT_APP_SETTINGS = {
  subscriptionCutoff: "20:00",
  riderLockout: "07:00",
  timezone: "Asia/Kolkata",
} as const;

export const SETTINGS_TIMEZONE_ERROR = "A timezone change would disrupt the business-date sequence";

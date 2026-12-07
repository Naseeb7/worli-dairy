export const USER_ROLES = ["consumer", "rider", "admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

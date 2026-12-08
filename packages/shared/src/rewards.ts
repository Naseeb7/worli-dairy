export const REWARD_TYPES = ["wallet_credit"] as const;
export type RewardType = (typeof REWARD_TYPES)[number];

export interface RewardMilestoneConfiguration {
  deliveryCount: number;
  rewardType: RewardType;
  valuePaise?: number;
  enabled: boolean;
}

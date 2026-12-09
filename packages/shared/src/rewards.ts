export const REWARD_TYPES = ["wallet_credit"] as const;
export type RewardType = (typeof REWARD_TYPES)[number];

export interface RewardMilestoneConfiguration {
  deliveryCount: number;
  rewardType: RewardType;
  valuePaise?: number;
  enabled: boolean;
}

export interface ConsumerRewardSummaryContract {
  currentStreak: number;
  lastSuccessfulDeliveryDate?: string;
  lastProcessedScheduledDeliveryDate?: string;
  nextMilestoneDays?: number;
  progressToNextMilestone?: number;
  awardedRewards: Array<{
    milestoneDays: number;
    deliveryDate: string;
    rewardType: RewardType;
    rewardValuePaise: number;
    awardedAt: string;
  }>;
}

export interface AdminRewardConfigurationContract {
  revision: number;
  milestones: RewardMilestoneConfiguration[];
}

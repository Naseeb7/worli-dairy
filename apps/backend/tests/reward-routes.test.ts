import jwt from "jsonwebtoken";
import request from "supertest";
import { env } from "../src/config/env";
import { createApp } from "../src/app";
import { getAdminRewardConfiguration, getConsumerRewardSummary, updateAdminRewardConfiguration } from "../src/domains/rewards/reward.service";

jest.mock("../src/domains/auth/auth.service", () => ({
  getCurrentUser: jest.fn(async (id: string) => ({
    id, name: "Demo user", phone: "9000000001",
    role: id.endsWith("01") ? "consumer" : id.endsWith("02") ? "rider" : "admin",
  })),
}));
jest.mock("../src/domains/rewards/reward.service", () => ({
  getAdminRewardConfiguration: jest.fn(async () => ({ revision: 1, milestones: [] })),
  getConsumerRewardSummary: jest.fn(async () => ({ currentStreak: 6, nextMilestoneDays: 7, progressToNextMilestone: 6, awardedRewards: [] })),
  updateAdminRewardConfiguration: jest.fn(async (milestones: unknown) => ({ revision: 2, milestones })),
}));

const app = createApp();
const token = (id: string) => `Bearer ${jwt.sign({ sub: id }, env.JWT_SECRET)}`;

describe("consumer reward summary API", () => {
  it("returns the authenticated consumer's streak and milestone data", async () => {
    const response = await request(app).get("/api/v1/rewards/me").set("Authorization", token("507f1f77bcf86cd799439001"));
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ currentStreak: 6, nextMilestoneDays: 7, progressToNextMilestone: 6 });
    expect(getConsumerRewardSummary).toHaveBeenCalledWith("507f1f77bcf86cd799439001");
  });

  it("rejects rider and admin access", async () => {
    for (const id of ["507f1f77bcf86cd799439002", "507f1f77bcf86cd799439003"]) {
      const response = await request(app).get("/api/v1/rewards/me").set("Authorization", token(id));
      expect(response.status).toBe(403);
    }
  });

  it("lets only Admins configure the three supported milestones", async () => {
    const body = { milestones: [7, 30, 90].map((deliveryCount) => ({ deliveryCount, rewardType: "wallet_credit", enabled: deliveryCount === 7, ...(deliveryCount === 7 ? { valuePaise: 500 } : {}) })) };
    const admin = await request(app).put("/api/v1/admin/rewards/configuration").set("Authorization", token("507f1f77bcf86cd799439003")).send(body);
    expect(admin.status).toBe(200);
    expect(admin.body.data).toMatchObject({ revision: 2, milestones: body.milestones });
    expect(updateAdminRewardConfiguration).toHaveBeenCalledWith(body.milestones, "507f1f77bcf86cd799439003");

    const consumer = await request(app).get("/api/v1/admin/rewards/configuration").set("Authorization", token("507f1f77bcf86cd799439001"));
    expect(consumer.status).toBe(403);

    const invalid = await request(app).put("/api/v1/admin/rewards/configuration").set("Authorization", token("507f1f77bcf86cd799439003"))
      .send({ milestones: [{ deliveryCount: 7, rewardType: "wallet_credit", enabled: true }] });
    expect(invalid.status).toBe(400);
  });
});

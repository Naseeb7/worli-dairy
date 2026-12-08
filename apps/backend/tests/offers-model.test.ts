import mongoose from "mongoose";
import { Offer } from "../src/domains/offers/offer.model";
import { OfferCustomerUsage } from "../src/domains/offers/offer-customer-usage.model";
import { OfferRedemption } from "../src/domains/offers/offer-redemption.model";
import { calculateRechargeBonusPaise } from "../src/domains/offers/offer.service";

const ids = {
  user: new mongoose.Types.ObjectId(),
  admin: new mongoose.Types.ObjectId(),
  offer: new mongoose.Types.ObjectId(),
  order: new mongoose.Types.ObjectId(),
};

describe("offer model foundations", () => {
  it("calculates recharge bonuses independently from capped order discounts with paise flooring", () => {
    expect(calculateRechargeBonusPaise({ valueType: "fixed_paise", value: 15_000 }, 10_000)).toBe(15_000);
    expect(calculateRechargeBonusPaise({ valueType: "percentage", value: 15 }, 101)).toBe(15);
    expect(calculateRechargeBonusPaise({ valueType: "percentage", value: 100 }, Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("accepts configured offer types and rejects invalid percentage values and date ranges", async () => {
    const valid = new Offer({
      name: "New subscriber bonus",
      type: "recharge_bonus",
      status: "scheduled",
      valueType: "percentage",
      value: 20,
      eligibilityAudience: "new_subscriber",
      startsAt: new Date("2026-01-01T00:00:00.000Z"),
      endsAt: new Date("2026-02-01T00:00:00.000Z"),
      perCustomerUsageLimit: 1,
      createdBy: ids.admin,
      updatedBy: ids.admin,
    });
    await expect(valid.validate()).resolves.toBeUndefined();

    const invalid = new Offer({
      name: "Invalid percentage",
      type: "order_discount",
      status: "active",
      valueType: "percentage",
      value: 101,
      eligibilityAudience: "all_customers",
      startsAt: new Date("2026-02-01T00:00:00.000Z"),
      endsAt: new Date("2026-01-01T00:00:00.000Z"),
      perCustomerUsageLimit: 1,
      createdBy: ids.admin,
      updatedBy: ids.admin,
    });
    const validationError = await invalid.validate().catch((error: { errors?: Record<string, unknown> }) => error);
    const errors = validationError && "errors" in validationError ? validationError.errors ?? {} : {};
    expect(errors.value).toBeDefined();
    expect(errors.endsAt).toBeDefined();
  });

  it("declares the customer usage unique index and immutable redemption uniqueness constraints", () => {
    expect(OfferCustomerUsage.schema.indexes()).toContainEqual([
      { offerId: 1, userId: 1 }, { unique: true },
    ]);
    expect(OfferRedemption.schema.indexes()).toContainEqual([
      { transactionType: 1, transactionId: 1 }, { unique: true },
    ]);
    expect(OfferRedemption.schema.indexes()).toContainEqual([
      { userId: 1, eligibilityKey: 1 },
      { unique: true, partialFilterExpression: { eligibilityKey: "new_subscriber" } },
    ]);
  });

  const redemptionInput = (audience: "all_customers" | "new_subscriber", eligibilityKey?: "new_subscriber") => ({
      offerId: ids.offer,
      userId: ids.user,
      transactionType: "order",
      transactionId: ids.order,
      ...(eligibilityKey ? { eligibilityKey } : {}),
      snapshot: {
        name: audience === "new_subscriber" ? "New subscriber offer" : "General offer",
        type: "order_discount",
        valueType: "fixed_paise",
        value: 500,
        eligibilityAudience: audience,
        startsAt: new Date("2026-01-01T00:00:00.000Z"),
        endsAt: new Date("2026-02-01T00:00:00.000Z"),
        perCustomerUsageLimit: 1,
        transactionAmountPaise: 1000,
        appliedAmountPaise: 500,
      },
    });

  it("accepts ordinary and keyed new-subscriber redemption snapshots separately", async () => {
    const ordinary = new OfferRedemption(redemptionInput("all_customers"));
    const newSubscriber = new OfferRedemption(redemptionInput("new_subscriber", "new_subscriber"));
    await expect(ordinary.validate()).resolves.toBeUndefined();
    await expect(newSubscriber.validate()).resolves.toBeUndefined();

    const missingKey = new OfferRedemption(redemptionInput("new_subscriber"));
    await expect(missingKey.validate()).rejects.toMatchObject({ errors: { eligibilityKey: expect.anything() } });

    const extraKey = new OfferRedemption(redemptionInput("all_customers", "new_subscriber"));
    await expect(extraKey.validate()).rejects.toMatchObject({ errors: { eligibilityKey: expect.anything() } });
  });

  it("does not permit changing persisted immutable snapshot fields through document setters", () => {
    const persisted = OfferRedemption.hydrate({
      _id: new mongoose.Types.ObjectId(),
      ...redemptionInput("new_subscriber", "new_subscriber"),
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    persisted.set("snapshot.value", 900);
    persisted.set("snapshot.transactionAmountPaise", 900);
    persisted.set("snapshot.appliedAmountPaise", 900);
    persisted.set("eligibilityKey", undefined);
    expect(persisted.snapshot.value).toBe(500);
    expect(persisted.snapshot.transactionAmountPaise).toBe(1000);
    expect(persisted.snapshot.appliedAmountPaise).toBe(500);
    expect(persisted.eligibilityKey).toBe("new_subscriber");
    expect(persisted.isModified()).toBe(false);
    expect(OfferRedemption.schema.path("snapshot").schema.path("value").options.immutable).toBe(true);
  });
});

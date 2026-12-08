import mongoose from "mongoose";
import { Offer } from "../src/domains/offers/offer.model";
import { OfferCustomerUsage } from "../src/domains/offers/offer-customer-usage.model";
import { OfferRedemption } from "../src/domains/offers/offer-redemption.model";

const ids = {
  user: new mongoose.Types.ObjectId(),
  admin: new mongoose.Types.ObjectId(),
  offer: new mongoose.Types.ObjectId(),
  order: new mongoose.Types.ObjectId(),
};

describe("offer model foundations", () => {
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

  it("validates immutable redemption snapshots", async () => {
    const redemption = new OfferRedemption({
      offerId: ids.offer,
      userId: ids.user,
      transactionType: "order",
      transactionId: ids.order,
      eligibilityKey: "new_subscriber",
      snapshot: {
        name: "New subscriber bonus",
        type: "order_discount",
        valueType: "fixed_paise",
        value: 500,
        eligibilityAudience: "new_subscriber",
        startsAt: new Date("2026-01-01T00:00:00.000Z"),
        endsAt: new Date("2026-02-01T00:00:00.000Z"),
        perCustomerUsageLimit: 1,
        appliedAmountPaise: 500,
      },
    });
    await expect(redemption.validate()).resolves.toBeUndefined();
    expect(OfferRedemption.schema.path("snapshot").schema.path("value").options.immutable).toBe(true);
  });
});

jest.mock("../src/domains/subscriptions/subscription.model", () => ({ Subscription: { create: jest.fn(), find: jest.fn(), findOne: jest.fn() }, subscriptionFrequencies: ["daily", "alternate_days", "weekdays"] }));
jest.mock("../src/domains/products/product.model", () => ({ Product: { findOne: jest.fn() } }));
jest.mock("../src/domains/settings/business-calendar.service", () => ({ getActiveBusinessSettings: jest.fn() }));
import { Product } from "../src/domains/products/product.model";
import { getActiveBusinessSettings } from "../src/domains/settings/business-calendar.service";
import { Subscription } from "../src/domains/subscriptions/subscription.model";
import { addBusinessDays, businessTimeAt } from "../src/utils/business-time";
import {
  cancelSubscription, changeSubscription, createSubscription, effectiveDate,
  getSubscription, pauseSubscription, resumeSubscription, skipDelivery,
  subscriptionCreateSchema, pauseInputSchema, subscriptionPatchSchema,
} from "../src/domains/subscriptions/subscription.service";

const activeProductQuery = (product: object | null) => ({ lean: jest.fn().mockResolvedValue(product) });
const calendarSettingsAt = (now = new Date()) => {
  const local = businessTimeAt(now, "Asia/Kolkata");
  return {
    subscriptionCutoff: "20:00", timezone: "Asia/Kolkata", riderLockout: "07:00",
    lastBusinessDate: local.time < "20:00" ? local.date : addBusinessDays(local.date, 1),
  };
};
const createSub = (overrides: Record<string, unknown> = {}) => ({
  _id: "sub-1", userId: "user-1", productId: "product-1", quantity: 1, frequency: "daily",
  status: "active", weekdays: undefined, pauseRanges: [], skippedDates: [], pendingChanges: [],
  push: jest.fn(function (this: { pendingChanges: unknown[] }, value: unknown) { this.pendingChanges.push(value); }),
  save: jest.fn().mockResolvedValue(undefined), ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  (getActiveBusinessSettings as jest.Mock).mockImplementation(async (now?: Date) => calendarSettingsAt(now));
  (Product.findOne as jest.Mock).mockReturnValue(activeProductQuery({ _id: "product-1" }));
});

describe("Subscription domain", () => {
  it("validates daily, alternate-day, and weekday configuration", () => {
    const base = { productId: "507f1f77bcf86cd799439011", quantity: 1 };
    expect(subscriptionCreateSchema.safeParse({ ...base, frequency: "daily" }).success).toBe(true);
    expect(subscriptionCreateSchema.safeParse({ ...base, frequency: "alternate_days" }).success).toBe(true);
    expect(subscriptionCreateSchema.safeParse({ ...base, frequency: "weekdays", weekdays: [1, 3, 5] }).success).toBe(true);
    expect(subscriptionCreateSchema.safeParse({ ...base, frequency: "weekdays" }).success).toBe(false);
    expect(subscriptionCreateSchema.safeParse({ ...base, frequency: "daily", weekdays: [1] }).success).toBe(false);
    expect(subscriptionCreateSchema.safeParse({ ...base, frequency: "daily", quantity: 0 }).success).toBe(false);
  });

  it("uses settings timezone and applies cutoff strictly before versus at/after 20:00 IST", async () => {
    expect(await effectiveDate(new Date("2026-01-01T14:29:00.000Z"))).toBe("2026-01-02");
    expect(await effectiveDate(new Date("2026-01-01T14:30:00.000Z"))).toBe("2026-01-03");
    expect(await effectiveDate(new Date("2026-01-01T14:31:00.000Z"))).toBe("2026-01-03");
  });

  it("creates a valid subscription with a cutoff-derived default start date", async () => {
    const created = { id: "sub-1" };
    (Subscription.create as jest.Mock).mockResolvedValue(created);
    await expect(createSubscription("user-1", {
      productId: "507f1f77bcf86cd799439011", quantity: 2, frequency: "alternate_days",
    })).resolves.toBe(created);
    expect(Subscription.create).toHaveBeenCalledWith(expect.objectContaining({
      userId: "user-1", startDate: expect.any(String), frequency: "alternate_days", quantity: 2, status: "active",
    }));
  });

  it("rejects missing or inactive products and past start dates", async () => {
    (Product.findOne as jest.Mock).mockReturnValue(activeProductQuery(null));
    await expect(createSubscription("user-1", { productId: "507f1f77bcf86cd799439011", quantity: 1, frequency: "daily" }))
      .rejects.toMatchObject({ code: "PRODUCT_UNAVAILABLE", statusCode: 422 });
    (Product.findOne as jest.Mock).mockReturnValue(activeProductQuery({ _id: "product-1" }));
    await expect(createSubscription("user-1", { productId: "507f1f77bcf86cd799439011", quantity: 1, frequency: "daily", startDate: "2020-01-01" }))
      .rejects.toMatchObject({ code: "INVALID_START_DATE", statusCode: 400 });
  });

  it("scopes reads to the consumer and hides another consumer's subscription", async () => {
    (Subscription.findOne as jest.Mock).mockResolvedValue(null);
    await expect(getSubscription("user-1", "sub-1")).rejects.toMatchObject({ code: "SUBSCRIPTION_NOT_FOUND", statusCode: 404 });
    expect(Subscription.findOne).toHaveBeenCalledWith({ _id: "sub-1", userId: "user-1" });
  });

  it("schedules configuration changes without overwriting current values", async () => {
    const subscription = createSub();
    (Subscription.findOne as jest.Mock).mockResolvedValue(subscription);
    const result = await changeSubscription("user-1", "sub-1", { quantity: 3 }, new Date("2026-01-01T14:29:00Z"));
    expect(result.quantity).toBe(1);
    expect(subscription.pendingChanges).toContainEqual({ effectiveDate: "2026-01-02", changes: { quantity: 3 } });
    expect(subscription.save).toHaveBeenCalled();
  });

  it("uses next-next-day for changes at cutoff and merges changes for the same effective date", async () => {
    const subscription = createSub();
    (Subscription.findOne as jest.Mock).mockResolvedValue(subscription);
    await changeSubscription("user-1", "sub-1", { quantity: 4 }, new Date("2026-01-01T14:30:00Z"));
    expect(subscription.pendingChanges).toContainEqual({ effectiveDate: "2026-01-03", changes: { quantity: 4 } });
    await changeSubscription("user-1", "sub-1", { quantity: 5 }, new Date("2026-01-01T14:31:00Z"));
    expect(subscription.pendingChanges).toContainEqual({ effectiveDate: "2026-01-03", changes: { quantity: 5 } });
    expect(subscription.pendingChanges.filter((change: { effectiveDate: string }) => change.effectiveDate === "2026-01-03")).toHaveLength(1);
  });

  it("clears pending weekdays when switching to daily or alternate-day frequency", async () => {
    for (const frequency of ["daily", "alternate_days"] as const) {
      const subscription = createSub({ frequency: "weekdays", weekdays: [1, 3, 5] });
      (Subscription.findOne as jest.Mock).mockResolvedValue(subscription);
      await changeSubscription("user-1", "sub-1", { frequency }, new Date("2026-01-01T14:29:00Z"));
      expect(subscription.pendingChanges).toContainEqual({ effectiveDate: "2026-01-02", changes: { frequency, weekdays: [] } });
    }
  });

  it("requires explicit valid weekdays when switching back to weekdays", async () => {
    expect(subscriptionPatchSchema.safeParse({ frequency: "weekdays" }).success).toBe(false);
    expect(subscriptionPatchSchema.safeParse({ frequency: "weekdays", weekdays: [1, 1] }).success).toBe(false);
    const subscription = createSub({ frequency: "daily", pendingChanges: [
      { effectiveDate: "2026-01-02", changes: { frequency: "daily", weekdays: [] } },
    ] });
    (Subscription.findOne as jest.Mock).mockResolvedValue(subscription);
    await expect(changeSubscription("user-1", "sub-1", { frequency: "weekdays" }, new Date("2026-01-01T14:29:00Z")))
      .rejects.toMatchObject({ code: "INVALID_WEEKDAYS" });
    await changeSubscription("user-1", "sub-1", { frequency: "weekdays", weekdays: [2, 4] }, new Date("2026-01-01T14:29:00Z"));
    expect(subscription.pendingChanges[0]).toMatchObject({ changes: { frequency: "weekdays", weekdays: [2, 4] } });
  });

  it("sorts out-of-order pending dates and derives configuration by effective date", async () => {
    const subscription = createSub({ pendingChanges: [
      { effectiveDate: "2026-01-05", changes: { frequency: "daily", weekdays: [] } },
      { effectiveDate: "2026-01-03", changes: { frequency: "weekdays", weekdays: [1, 3] } },
    ] });
    (Subscription.findOne as jest.Mock).mockResolvedValue(subscription);
    await changeSubscription("user-1", "sub-1", { quantity: 5 }, new Date("2026-01-01T14:29:00Z"));
    expect(subscription.pendingChanges.map((change: { effectiveDate: string }) => change.effectiveDate)).toEqual(["2026-01-02", "2026-01-03", "2026-01-05"]);
    await changeSubscription("user-1", "sub-1", { frequency: "weekdays", weekdays: [2, 4] }, new Date("2026-01-02T14:29:00Z"));
    expect(subscription.pendingChanges.map((change: { effectiveDate: string }) => change.effectiveDate)).toEqual(["2026-01-02", "2026-01-03", "2026-01-05"]);
    expect(subscription.pendingChanges[1]).toMatchObject({ changes: { frequency: "weekdays", weekdays: [2, 4] } });
  });

  it("merges distinct same-date fields and lets a later request replace only its field", async () => {
    const subscription = createSub({ pendingChanges: [{ effectiveDate: "2026-01-02", changes: { quantity: 3 } }] });
    (Subscription.findOne as jest.Mock).mockResolvedValue(subscription);
    await changeSubscription("user-1", "sub-1", { productId: "507f1f77bcf86cd799439012" }, new Date("2026-01-01T14:29:00Z"));
    await changeSubscription("user-1", "sub-1", { quantity: 4 }, new Date("2026-01-01T14:29:00Z"));
    expect(subscription.pendingChanges).toHaveLength(1);
    expect(subscription.pendingChanges[0]).toMatchObject({ effectiveDate: "2026-01-02", changes: { quantity: 4, productId: "507f1f77bcf86cd799439012" } });
  });

  it("validates products when scheduled changes change the product", async () => {
    (Subscription.findOne as jest.Mock).mockResolvedValue(createSub());
    (Product.findOne as jest.Mock).mockReturnValue(activeProductQuery(null));
    await expect(changeSubscription("user-1", "sub-1", { productId: "507f1f77bcf86cd799439012" }))
      .rejects.toMatchObject({ code: "PRODUCT_UNAVAILABLE" });
  });

  it("stores inclusive pause ranges and resumes before the requested date", async () => {
    const subscription = createSub();
    (Subscription.findOne as jest.Mock).mockResolvedValue(subscription);
    const paused = await pauseSubscription("user-1", "sub-1", { startDate: "2026-01-02", endDate: "2026-01-05" }, new Date("2026-01-01T14:29:00Z"));
    expect(paused.pauseRanges).toContainEqual({ startDate: "2026-01-02", endDate: "2026-01-05" });
    const resumed = await resumeSubscription("user-1", "sub-1", { date: "2026-01-04" }, new Date("2026-01-01T14:29:00Z"));
    expect(resumed.pauseRanges).toContainEqual({ startDate: "2026-01-02", endDate: "2026-01-03" });
  });

  it("rejects overlapping or invalid pause ranges", async () => {
    expect(pauseInputSchema.safeParse({ startDate: "2026-01-05", endDate: "2026-01-04" }).success).toBe(false);
    const subscription = createSub({ pauseRanges: [{ startDate: "2026-01-03", endDate: "2026-01-06" }] });
    (Subscription.findOne as jest.Mock).mockResolvedValue(subscription);
    await expect(pauseSubscription("user-1", "sub-1", { startDate: "2026-01-04", endDate: "2026-01-07" }, new Date("2026-01-01T14:29:00Z")))
      .rejects.toMatchObject({ code: "PAUSE_OVERLAP" });
  });

  it("adds skipped dates idempotently and schedules cancellation by cutoff", async () => {
    const subscription = createSub();
    (Subscription.findOne as jest.Mock).mockResolvedValue(subscription);
    await skipDelivery("user-1", "sub-1", "2026-01-02", new Date("2026-01-01T14:29:00Z"));
    await skipDelivery("user-1", "sub-1", "2026-01-02", new Date("2026-01-01T14:29:00Z"));
    expect(subscription.skippedDates).toEqual(["2026-01-02"]);
    await cancelSubscription("user-1", "sub-1", new Date("2026-01-01T14:30:00Z"));
    expect(subscription.pendingChanges).toContainEqual({ effectiveDate: "2026-01-03", changes: { status: "cancelled" } });
  });

  it("returns one existing cancellation and rejects every subsequent mutation", async () => {
    const subscription = createSub();
    (Subscription.findOne as jest.Mock).mockResolvedValue(subscription);
    const first = await cancelSubscription("user-1", "sub-1", new Date("2026-01-01T14:29:00Z"));
    const second = await cancelSubscription("user-1", "sub-1", new Date("2026-01-01T14:30:00Z"));
    expect(second).toBe(first);
    expect(subscription.pendingChanges).toHaveLength(1);
    expect(subscription.save).toHaveBeenCalledTimes(1);
    await expect(changeSubscription("user-1", "sub-1", { quantity: 2 })).rejects.toMatchObject({ code: "CANCELLATION_PENDING" });
    await expect(pauseSubscription("user-1", "sub-1", { startDate: "2026-01-02", endDate: "2026-01-03" })).rejects.toMatchObject({ code: "CANCELLATION_PENDING" });
    await expect(resumeSubscription("user-1", "sub-1", {})).rejects.toMatchObject({ code: "CANCELLATION_PENDING" });
    await expect(skipDelivery("user-1", "sub-1", "2026-01-02")).rejects.toMatchObject({ code: "CANCELLATION_PENDING" });
  });
});





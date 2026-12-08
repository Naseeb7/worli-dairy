import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { env } from "../src/config/env";
import { User } from "../src/domains/users/user.model";
import { Subscription } from "../src/domains/subscriptions/subscription.model";
import { Order } from "../src/domains/orders/order.model";
import { Offer } from "../src/domains/offers/offer.model";
import { OfferRedemption } from "../src/domains/offers/offer-redemption.model";
import { OfferCustomerUsage } from "../src/domains/offers/offer-customer-usage.model";
import { Wallet, WalletTransaction } from "../src/domains/wallet/wallet.model";
import { Recharge } from "../src/domains/payments/recharge.model";
import { RechargePayment } from "../src/domains/payments/recharge-payment.model";
import { PaymentWebhookEvent } from "../src/domains/payments/payment-webhook-event.model";
import { RechargeReconciliation } from "../src/domains/payments/recharge-reconciliation.model";
import { createRecharge, reconcileRechargeOrder } from "../src/domains/payments/recharge.service";
import { processRazorpayWebhook } from "../src/domains/payments/settlement.service";

jest.mock("../src/domains/payments/razorpay.client", () => ({
  getRazorpayPublicKeyId: jest.fn(() => "rzp_test_integration"),
  createRazorpayOrder: jest.fn(),
  findRazorpayOrdersByReceipt: jest.fn(),
  fetchRazorpayPayment: jest.fn(),
  verifyRazorpayWebhookSignature: jest.fn(),
}));

import { createRazorpayOrder, findRazorpayOrdersByReceipt } from "../src/domains/payments/razorpay.client";

const runIntegration = process.env.RUN_RECHARGE_PAYMENT_INTEGRATION_TESTS === "true";
const integrationDescribe = runIntegration ? describe : describe.skip;
jest.setTimeout(30_000);

integrationDescribe("Recharge payment settlement integration", () => {
  let consumerId: mongoose.Types.ObjectId;
  let adminId: mongoose.Types.ObjectId;
  let phoneSequence = 0;

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI, { dbName: `worli_recharge_test_${randomUUID().slice(0, 8)}` });
    await Promise.all([
      User.init(), Subscription.init(), Order.init(), Offer.init(), OfferRedemption.init(), OfferCustomerUsage.init(),
      Wallet.init(), WalletTransaction.init(), Recharge.init(), RechargePayment.init(), PaymentWebhookEvent.init(),
      RechargeReconciliation.init(),
    ]);
  });

  afterEach(async () => {
    if (mongoose.connection.readyState !== 1) return;
    await Promise.all([
      User.deleteMany({}), Subscription.deleteMany({}), Order.deleteMany({}), Offer.deleteMany({}),
      OfferRedemption.deleteMany({}), OfferCustomerUsage.deleteMany({}), Wallet.deleteMany({}),
      WalletTransaction.deleteMany({}), Recharge.deleteMany({}), RechargePayment.deleteMany({}),
      PaymentWebhookEvent.deleteMany({}), RechargeReconciliation.deleteMany({}),
    ]);
    jest.clearAllMocks();
  });

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  beforeEach(async () => {
    const [consumer, admin] = await User.create([
      { name: "Recharge Consumer", phone: String(9100000000 + ++phoneSequence), role: "consumer", isActive: true },
      { name: "Recharge Admin", phone: String(9200000000 + ++phoneSequence), role: "admin", isActive: true },
    ]);
    consumerId = consumer._id;
    adminId = admin._id;
  });

  async function createPendingRecharge(amountPaise = 1000, idempotencyKey = randomUUID()) {
    const recharge = await Recharge.create({
      userId: consumerId,
      amountPaise,
      currency: "INR",
      idempotencyKey,
      requestHash: `hash-${idempotencyKey}`,
      receipt: `worli_${randomUUID().replace(/-/g, "")}`.slice(0, 40),
      status: "awaiting_payment",
      providerOrderId: `order_${randomUUID().replace(/-/g, "")}`.slice(0, 40),
    });
    return recharge;
  }

  async function addRechargeBonus(value = 250) {
    return Offer.create({
      name: "Recharge bonus",
      type: "recharge_bonus",
      status: "active",
      valueType: "fixed_paise",
      value,
      eligibilityAudience: "all_customers",
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 60_000),
      perCustomerUsageLimit: 2,
      createdBy: adminId,
      updatedBy: adminId,
    });
  }

  function payment(recharge: { providerOrderId: string; amountPaise: number }, id: string, status: "authorized" | "failed" | "captured") {
    return {
      providerPaymentId: id,
      providerOrderId: recharge.providerOrderId,
      amountPaise: recharge.amountPaise,
      currency: "INR",
      status,
      ...(status === "captured" ? { capturedAt: new Date() } : {}),
    } as const;
  }

  it("deduplicates repeated non-captured webhook events and allows authorized-to-captured settlement", async () => {
    const recharge = await createPendingRecharge();
    const authorized = payment(recharge, "pay_authorized_then_captured", "authorized");
    const first = await processRazorpayWebhook({ eventId: "evt_authorized", eventType: "payment.authorized", payment: authorized });
    const duplicate = await processRazorpayWebhook({ eventId: "evt_authorized", eventType: "payment.authorized", payment: authorized });
    expect(first).toMatchObject({ duplicate: false, outcome: "processed", paymentStatus: "authorized" });
    expect(duplicate).toMatchObject({ duplicate: true, outcome: "processed" });

    const captured = await processRazorpayWebhook({
      eventId: "evt_captured", eventType: "payment.captured", payment: payment(recharge, authorized.providerPaymentId, "captured"),
    });
    expect(captured).toMatchObject({ duplicate: false, outcome: "processed", paymentStatus: "captured" });
    expect(await Recharge.findById(recharge._id).lean()).toMatchObject({ status: "settled", settledPaymentId: authorized.providerPaymentId });
    expect(await WalletTransaction.countDocuments({ rechargeId: recharge._id })).toBe(1);
    expect(await PaymentWebhookEvent.countDocuments({ eventId: "evt_authorized" })).toBe(1);
  });

  it("records principal and selected bonus separately and never credits twice on captured replay", async () => {
    const recharge = await createPendingRecharge(1000);
    const offer = await addRechargeBonus(350);
    const captured = payment(recharge, "pay_bonus_once", "captured");
    await processRazorpayWebhook({ eventId: "evt_bonus_first", eventType: "payment.captured", payment: captured });
    await processRazorpayWebhook({ eventId: "evt_bonus_retry", eventType: "payment.captured", payment: captured });

    const entries = await WalletTransaction.find({ rechargeId: recharge._id }).sort({ type: 1 }).lean();
    expect(entries).toHaveLength(2);
    expect(entries.map(({ type, amountPaise }) => [type, amountPaise])).toEqual([
      ["recharge_bonus_credit", 350], ["recharge_principal_credit", 1000],
    ]);
    expect(entries[0].balanceAfterPaise + entries[1].balanceAfterPaise).toBeGreaterThan(0);
    expect(await Wallet.findOne({ userId: consumerId }).lean()).toMatchObject({ balancePaise: 1350 });
    expect(await OfferRedemption.countDocuments({ transactionType: "recharge", transactionId: recharge._id, offerId: offer._id })).toBe(1);
    expect(await OfferCustomerUsage.findOne({ offerId: offer._id, userId: consumerId }).lean()).toMatchObject({ usageCount: 1 });
  });

  it("leaves the failed non-captured state unchanged until capture and does not regress after capture", async () => {
    const recharge = await createPendingRecharge();
    await processRazorpayWebhook({ eventId: "evt_failed", eventType: "payment.failed", payment: payment(recharge, "pay_late_capture", "failed") });
    await processRazorpayWebhook({ eventId: "evt_late_authorized", eventType: "payment.authorized", payment: payment(recharge, "pay_late_capture", "authorized") });
    expect(await RechargePayment.findOne({ providerPaymentId: "pay_late_capture" }).lean()).toMatchObject({ status: "failed" });

    await processRazorpayWebhook({ eventId: "evt_late_capture", eventType: "payment.captured", payment: payment(recharge, "pay_late_capture", "captured") });
    await processRazorpayWebhook({ eventId: "evt_out_of_order_failed", eventType: "payment.failed", payment: payment(recharge, "pay_late_capture", "failed") });
    expect(await RechargePayment.findOne({ providerPaymentId: "pay_late_capture" }).lean()).toMatchObject({ status: "captured" });
    expect(await Recharge.findById(recharge._id).lean()).toMatchObject({ status: "settled" });
    expect(await WalletTransaction.countDocuments({ rechargeId: recharge._id })).toBe(1);
  });

  it("records a second distinct captured payment for reconciliation without replacing the settled payment", async () => {
    const recharge = await createPendingRecharge();
    const results = await Promise.all([
      processRazorpayWebhook({ eventId: "evt_capture_a", eventType: "payment.captured", payment: payment(recharge, "pay_capture_a", "captured") }),
      processRazorpayWebhook({ eventId: "evt_capture_b", eventType: "payment.captured", payment: payment(recharge, "pay_capture_b", "captured") }),
    ]);
    const settled = await Recharge.findById(recharge._id).lean();
    expect(settled?.status).toBe("settled");
    expect(["pay_capture_a", "pay_capture_b"]).toContain(settled?.settledPaymentId);
    expect(await WalletTransaction.countDocuments({ rechargeId: recharge._id })).toBe(1);
    expect(await RechargeReconciliation.countDocuments({ rechargeId: recharge._id, type: "duplicate_capture", status: "open" })).toBe(1);
    expect(results.filter(({ outcome }) => outcome === "reconciliation_required")).toHaveLength(1);
  });

  it("keeps a late capture on an abandoned recharge out of the wallet and records reconciliation", async () => {
    const recharge = await createPendingRecharge();
    await Recharge.updateOne({ _id: recharge._id }, { $set: { status: "abandoned" } });
    const result = await processRazorpayWebhook({
      eventId: "evt_late_abandoned_capture",
      eventType: "payment.captured",
      payment: payment(recharge, "pay_late_abandoned", "captured"),
    });
    expect(result).toMatchObject({ outcome: "reconciliation_required", paymentStatus: "reconciliation_required" });
    expect(await Recharge.findById(recharge._id).lean()).toMatchObject({ status: "abandoned" });
    expect(await WalletTransaction.countDocuments({ rechargeId: recharge._id })).toBe(0);
    expect(await RechargeReconciliation.findOne({ rechargeId: recharge._id, type: "late_capture_abandoned" }).lean()).toMatchObject({ status: "open" });
  });

  it("rolls back payment, offer usage, redemption and wallet changes after a transactional failure, then allows retry", async () => {
    const recharge = await createPendingRecharge(1000);
    const offer = await addRechargeBonus(200);
    await Wallet.create({ userId: consumerId, balancePaise: Number.MAX_SAFE_INTEGER });
    const input = { eventId: "evt_retry_after_failure", eventType: "payment.captured", payment: payment(recharge, "pay_retry_after_failure", "captured") };
    await expect(processRazorpayWebhook(input)).rejects.toMatchObject({ statusCode: 409, code: "WALLET_BALANCE_LIMIT_EXCEEDED" });
    expect(await PaymentWebhookEvent.countDocuments({ eventId: input.eventId })).toBe(0);
    expect(await RechargePayment.countDocuments({ providerPaymentId: input.payment.providerPaymentId })).toBe(0);
    expect(await OfferRedemption.countDocuments({ offerId: offer._id })).toBe(0);
    expect(await OfferCustomerUsage.countDocuments({ offerId: offer._id })).toBe(0);
    expect(await Recharge.findById(recharge._id).lean()).toMatchObject({ status: "awaiting_payment" });
    expect(await WalletTransaction.countDocuments({ rechargeId: recharge._id })).toBe(0);

    await Wallet.updateOne({ userId: consumerId }, { $set: { balancePaise: 0 } });
    await expect(processRazorpayWebhook(input)).resolves.toMatchObject({ duplicate: false, outcome: "processed" });
    expect(await Recharge.findById(recharge._id).lean()).toMatchObject({ status: "settled" });
    expect(await OfferCustomerUsage.findOne({ offerId: offer._id, userId: consumerId }).lean()).toMatchObject({ usageCount: 1 });
    expect(await WalletTransaction.countDocuments({ rechargeId: recharge._id })).toBe(2);
  });

  it("allows concurrent same-key creation to claim only one Razorpay order and recovers an ambiguous timeout by receipt", async () => {
    let resolveProviderOrder: ((value: { id: string; amount: number; currency: string; receipt: string }) => void) | undefined;
    (createRazorpayOrder as jest.Mock).mockImplementation(() => new Promise((resolve) => { resolveProviderOrder = resolve; }));
    const input = { amountPaise: 500, idempotencyKey: "same-key-race" };
    const firstPromise = createRecharge(String(consumerId), input);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = await createRecharge(String(consumerId), input);
    expect(second.pending).toBe(true);
    expect(createRazorpayOrder).toHaveBeenCalledTimes(1);
    const pending = await Recharge.findOne({ userId: consumerId, idempotencyKey: input.idempotencyKey }).lean();
    expect(pending?.receipt).toMatch(/^worli_/);

    resolveProviderOrder?.({ id: "order_recovered", amount: 500, currency: "INR", receipt: pending!.receipt });
    const first = await firstPromise;
    expect(first.recharge).toMatchObject({ status: "awaiting_payment", razorpayOrderId: "order_recovered" });

    const timeoutInput = { amountPaise: 700, idempotencyKey: "timeout-recovery" };
    (createRazorpayOrder as jest.Mock).mockRejectedValueOnce(new Error("ambiguous timeout"));
    const unknown = await createRecharge(String(consumerId), timeoutInput);
    expect(unknown.pending).toBe(true);
    const unknownRow = await Recharge.findOne({ userId: consumerId, idempotencyKey: timeoutInput.idempotencyKey }).lean();
    expect(unknownRow?.status).toBe("order_creation_unknown");
    (findRazorpayOrdersByReceipt as jest.Mock).mockResolvedValueOnce([{
      id: "order_from_receipt", amount: 700, currency: "INR", receipt: unknownRow!.receipt,
    }]);
    const linked = await reconcileRechargeOrder(String(unknownRow!._id), String(adminId), "Provider lookup", "Receipt query matched exact order");
    expect(linked).toMatchObject({ status: "awaiting_payment", razorpayOrderId: "order_from_receipt" });
    expect(await RechargeReconciliation.findOne({ rechargeId: unknownRow!._id }).lean()).toMatchObject({ status: "resolved" });
  });
});

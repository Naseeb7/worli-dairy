import { createHmac } from "node:crypto";
import { verifyCheckoutSignature, verifyWebhookSignature } from "../src/domains/payments/payment-signatures";

describe("Razorpay payment signatures", () => {
  const secret = "test-secret";

  it("verifies checkout signatures for the stored order and payment identity", () => {
    const signature = createHmac("sha256", secret).update("order_1|pay_1").digest("hex");
    expect(verifyCheckoutSignature("order_1", "pay_1", signature, secret)).toBe(true);
    expect(verifyCheckoutSignature("order_2", "pay_1", signature, secret)).toBe(false);
    expect(verifyCheckoutSignature("order_1", "pay_2", "invalid", secret)).toBe(false);
  });

  it("verifies webhook signatures against the exact raw request bytes", () => {
    const rawBody = Buffer.from('{"event":"payment.captured"}');
    const signature = createHmac("sha256", secret).update(rawBody).digest("hex");
    expect(verifyWebhookSignature(rawBody, signature, secret)).toBe(true);
    expect(verifyWebhookSignature(Buffer.from('{ "event":"payment.captured"}'), signature, secret)).toBe(false);
    expect(verifyWebhookSignature(rawBody, signature, undefined)).toBe(false);
  });
});

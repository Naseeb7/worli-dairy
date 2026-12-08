import { Router } from "express";
import { z } from "zod";
import { API_ERROR_CODES } from "@worli-dairy/shared";
import { AppError } from "../../middleware/error-handler";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { sendSuccess } from "../../utils/api-response";
import { MAX_AUDIT_REASON_LENGTH } from "../../utils/validation-limits";
import { verifyRazorpayWebhookSignature } from "./razorpay.client";
import { providerPaymentFromEvent, providerReceiptFromEvent, processRazorpayWebhook } from "./settlement.service";
import {
  abandonUnknownRecharge,
  getAdminReconciliationQueue,
  reconcileRechargeOrder,
  resolveRechargeReconciliation,
} from "./recharge.service";

export const razorpayWebhookRoutes = Router();
const adminRouter = Router();
const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const idParams = z.object({ params: z.object({ rechargeId: objectId }) });
const caseParams = z.object({ params: z.object({ caseId: objectId }) });
const auditBody = z.object({
  reason: z.string().trim().min(1).max(MAX_AUDIT_REASON_LENGTH),
  evidence: z.string().trim().min(1).max(500),
}).strict();
const auditSchema = z.object({ params: idParams.shape.params, body: auditBody });
const resolveSchema = z.object({ params: caseParams.shape.params, body: auditBody });

razorpayWebhookRoutes.post("/", async (req, res) => {
  if (!Buffer.isBuffer(req.body)) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Webhook body must be raw JSON bytes");
  }
  const signature = req.header("x-razorpay-signature");
  if (!verifyRazorpayWebhookSignature(req.body, signature)) {
    throw new AppError(401, API_ERROR_CODES.PAYMENT_SIGNATURE_INVALID, "Payment webhook signature is invalid");
  }
  const eventId = req.header("x-razorpay-event-id");
  if (!eventId || eventId.length > 128) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Payment webhook event ID is required");
  }
  let payload: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(req.body.toString("utf8"));
    const result = z.record(z.string(), z.unknown()).safeParse(parsed);
    if (!result.success || typeof result.data.event !== "string") throw new Error("Invalid webhook payload");
    payload = result.data;
  } catch {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Payment webhook payload is invalid");
  }
  const result = await processRazorpayWebhook({
    eventId,
    eventType: payload.event as string,
    payment: providerPaymentFromEvent(payload),
    receipt: providerReceiptFromEvent(payload),
  });
  sendSuccess(res, result);
});

adminRouter.use(authenticate, authorizeRole("admin"));
adminRouter.get("/recharges/reconciliation", async (_req, res) => {
  sendSuccess(res, { cases: await getAdminReconciliationQueue() });
});
adminRouter.post("/recharges/:rechargeId/reconcile-order", validateRequest(auditSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof auditSchema>>(req);
  sendSuccess(res, await reconcileRechargeOrder(params.rechargeId, req.user!.id, body.reason, body.evidence));
});
adminRouter.post("/recharges/:rechargeId/abandon", validateRequest(auditSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof auditSchema>>(req);
  sendSuccess(res, await abandonUnknownRecharge(params.rechargeId, req.user!.id, body.reason, body.evidence));
});
adminRouter.post("/recharge-reconciliation/:caseId/resolve", validateRequest(resolveSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof resolveSchema>>(req);
  sendSuccess(res, await resolveRechargeReconciliation(params.caseId, req.user!.id, body.reason, body.evidence));
});

export const adminPaymentRoutes = adminRouter;

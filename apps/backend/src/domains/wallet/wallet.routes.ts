import { Router } from "express";
import { z } from "zod";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { sendSuccess } from "../../utils/api-response";
import { MAX_AUDIT_REASON_LENGTH } from "../../utils/validation-limits";
import { adjustWallet, getWallet, listWalletTransactions } from "./wallet.service";
import { createRecharge, getRecharge, listRecharges, refreshRechargePaymentStatus } from "../payments/recharge.service";
import { verifyCheckoutAndSettle } from "../payments/settlement.service";

const router = Router();
const adminRouter = Router();
const userIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
const paramsSchema = z.object({ params: z.object({ userId: userIdSchema }) });
const adjustmentSchema = z.object({
  params: z.object({ userId: userIdSchema }),
  body: z.object({
    type: z.enum(["credit", "debit"]),
    amountPaise: z.number().int().positive().safe(),
    reason: z.string().trim().min(1).max(MAX_AUDIT_REASON_LENGTH),
    idempotencyKey: z.string().trim().min(1).max(128),
  }),
});
const createRechargeSchema = z.object({
  body: z.object({
    amountPaise: z.number().int().safe(),
    idempotencyKey: z.string().trim().min(1).max(128),
  }).strict(),
});
const rechargeParamsSchema = z.object({ params: z.object({ rechargeId: userIdSchema }) });
const verifyRechargeSchema = z.object({
  params: z.object({ rechargeId: userIdSchema }),
  body: z.object({
    razorpay_order_id: z.string().min(1).max(64),
    razorpay_payment_id: z.string().min(1).max(64),
    razorpay_signature: z.string().regex(/^[a-f\d]{64}$/i),
  }).strict(),
});

router.use(authenticate, authorizeRole("consumer"));
router.get("/", async (req, res) => sendSuccess(res, await getWallet(req.user!.id)));
router.get("/transactions", async (req, res) => sendSuccess(res, await listWalletTransactions(req.user!.id)));
router.post("/recharges", validateRequest(createRechargeSchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof createRechargeSchema>>(req);
  const result = await createRecharge(req.user!.id, body);
  sendSuccess(res, { ...result.recharge, razorpayKeyId: result.razorpayKeyId }, {
    statusCode: result.pending ? 202 : result.created ? 201 : 200,
  });
});
router.get("/recharges", async (req, res) => sendSuccess(res, { recharges: await listRecharges(req.user!.id) }));
router.post("/recharges/:rechargeId/verify", validateRequest(verifyRechargeSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof verifyRechargeSchema>>(req);
  const result = await verifyCheckoutAndSettle({
    rechargeId: params.rechargeId,
    userId: req.user!.id,
    submittedOrderId: body.razorpay_order_id,
    paymentId: body.razorpay_payment_id,
    signature: body.razorpay_signature,
  });
  sendSuccess(res, result);
});
router.post("/recharges/:rechargeId/refresh", validateRequest(rechargeParamsSchema), async (req, res) => {
  const { params } = getValidated<z.infer<typeof rechargeParamsSchema>>(req);
  sendSuccess(res, await refreshRechargePaymentStatus(req.user!.id, params.rechargeId));
});
router.get("/recharges/:rechargeId", validateRequest(rechargeParamsSchema), async (req, res) => {
  const { params } = getValidated<z.infer<typeof rechargeParamsSchema>>(req);
  sendSuccess(res, await getRecharge(req.user!.id, params.rechargeId));
});

adminRouter.post("/users/:userId/wallet-adjustments", authenticate, authorizeRole("admin"), validateRequest(adjustmentSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof adjustmentSchema>>(req);
  const result = await adjustWallet(params.userId, body);
  sendSuccess(res, result, { statusCode: result.replayed ? 200 : 201 });
});

export const walletRoutes = router;
export const adminWalletRoutes = adminRouter;

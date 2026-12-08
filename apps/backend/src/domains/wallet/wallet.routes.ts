import { Router } from "express";
import { z } from "zod";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { sendSuccess } from "../../utils/api-response";
import { MAX_AUDIT_REASON_LENGTH } from "../../utils/validation-limits";
import { adjustWallet, getWallet, listWalletTransactions } from "./wallet.service";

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

router.use(authenticate, authorizeRole("consumer"));
router.get("/", async (req, res) => sendSuccess(res, await getWallet(req.user!.id)));
router.get("/transactions", async (req, res) => sendSuccess(res, await listWalletTransactions(req.user!.id)));

adminRouter.post("/users/:userId/wallet-adjustments", authenticate, authorizeRole("admin"), validateRequest(adjustmentSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof adjustmentSchema>>(req);
  const result = await adjustWallet(params.userId, body);
  sendSuccess(res, result, { statusCode: result.replayed ? 200 : 201 });
});

export const walletRoutes = router;
export const adminWalletRoutes = adminRouter;

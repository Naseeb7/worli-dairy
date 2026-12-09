import { Router } from "express";
import { z } from "zod";
import { API_ERROR_CODES } from "@worli-dairy/shared";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { authenticateOrderGenerationTrigger } from "../../middleware/authenticate-order-generation";
import { AppError } from "../../middleware/error-handler";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { sendSuccess } from "../../utils/api-response";
import { MAX_AUDIT_REASON_LENGTH } from "../../utils/validation-limits";
import { backfillMissedOrderGeneration, generateOrders, retryFailedOrderGeneration } from "./order-generation.service";
import { cancelScheduledOrder, getOrderGenerationRun, listOrdersForDate } from "./order-operations.service";
import { getTomorrowDemand } from "./order-demand.service";

const schedulerRouter = Router();
const adminRouter = Router();
const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
const runParams = z.object({ params: z.object({ runId: objectId }) });
const backfillBody = z.object({ body: z.object({ deliveryDate: businessDate }) });
const cancelOrderInput = z.object({
  params: z.object({ orderId: objectId }),
  body: z.object({ reason: z.string().trim().min(1).max(MAX_AUDIT_REASON_LENGTH) }),
});
const ordersQuery = z.object({ query: z.object({ deliveryDate: businessDate }) });

function publicGenerationResult(result: Awaited<ReturnType<typeof generateOrders>>) {
  const run = result.run as Record<string, unknown> | null;
  return {
    acquired: result.acquired,
    run: run ? {
      id: String(run._id), businessDate: run.businessDate, cutoffAt: run.cutoffAt,
      status: run.status, attemptCount: run.attemptCount, retryCycle: run.retryCycle,
      completedAt: run.completedAt, failureSummary: run.failureSummary,
    } : null,
  };
}

schedulerRouter.post("/order-generation", authenticateOrderGenerationTrigger, async (_req, res) => {
  sendSuccess(res, publicGenerationResult(await generateOrders()));
});

adminRouter.use(authenticate, authorizeRole("admin"));
adminRouter.get("/demand/tomorrow", async (_req, res) => sendSuccess(res, await getTomorrowDemand()));
adminRouter.post("/order-generation/backfill", validateRequest(backfillBody), async (req, res) => {
  const { body } = getValidated<z.infer<typeof backfillBody>>(req);
  sendSuccess(res, publicGenerationResult(await backfillMissedOrderGeneration(body.deliveryDate)));
});
adminRouter.get("/order-generation-runs/:runId", validateRequest(runParams), async (req, res) => {
  const { params } = getValidated<z.infer<typeof runParams>>(req);
  sendSuccess(res, await getOrderGenerationRun(params.runId));
});
adminRouter.post("/order-generation-runs/:runId/retry", validateRequest(runParams), async (req, res) => {
  const { params } = getValidated<z.infer<typeof runParams>>(req);
  const result = await retryFailedOrderGeneration(params.runId);
  sendSuccess(res, publicGenerationResult(result));
});
adminRouter.get("/orders", validateRequest(ordersQuery), async (req, res) => {
  const { query } = getValidated<z.infer<typeof ordersQuery>>(req);
  sendSuccess(res, { orders: await listOrdersForDate(query.deliveryDate) });
});
adminRouter.post("/orders/:orderId/cancel", validateRequest(cancelOrderInput), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof cancelOrderInput>>(req);
  if (!req.user) throw new AppError(401, API_ERROR_CODES.UNAUTHENTICATED, "Authentication is required");
  sendSuccess(res, await cancelScheduledOrder(params.orderId, req.user.id, body.reason));
});

export const schedulerOrderRoutes = schedulerRouter;
export const adminOrderRoutes = adminRouter;

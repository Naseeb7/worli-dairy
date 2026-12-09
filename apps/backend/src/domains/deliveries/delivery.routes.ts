import { Router } from "express";
import { z } from "zod";
import { RIDER_NOT_DELIVERED_REASONS } from "@worli-dairy/shared";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { authenticateOrderGenerationTrigger } from "../../middleware/authenticate-order-generation";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { sendSuccess } from "../../utils/api-response";
import { MAX_AUDIT_REASON_LENGTH } from "../../utils/validation-limits";
import { listTodayAssignedRouteStates, startRiderRoute } from "../routes/route.service";
import { getConsumerUpcomingDelivery, listConsumerDeliveryCalendar } from "./consumer-calendar.service";
import { getActiveBusinessSettings } from "../settings/business-calendar.service";
import {
  listPendingDeliveryReviews,
  listDeliveryActionHistory,
  listTodayDeliveryStops,
  getTodayRiderDeliveryWindow,
  getTodayRiderLoadSummary,
  processDeliveryLockout,
  reviewPendingDeliveryAction,
  submitRiderDeliveryAction,
} from "./delivery.service";

const riderRouter = Router();
const adminRouter = Router();
const internalRouter = Router();
const consumerRouter = Router();
const orderId = z.string().regex(/^[a-f\d]{24}$/i);
const gpsSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().finite().nonnegative().optional(),
});
const actionSchema = z.object({
  params: z.object({ orderId }),
  body: z.object({
    idempotencyKey: z.string().trim().min(1).max(128),
    outcome: z.enum(["delivered", "not_delivered"]),
    reason: z.enum(RIDER_NOT_DELIVERED_REASONS).optional(),
    deviceTimestamp: z.string().datetime({ offset: true }).optional(),
    gps: gpsSchema.optional(),
  }).superRefine((body, context) => {
    if (body.outcome === "delivered" && (!body.deviceTimestamp || !body.gps)) {
      context.addIssue({ code: "custom", message: "Delivered actions require deviceTimestamp and GPS proof", path: ["gps"] });
    }
    if (body.outcome === "not_delivered" && !body.reason) {
      context.addIssue({ code: "custom", message: "Not Delivered actions require a reason", path: ["reason"] });
    }
    if (body.outcome === "delivered" && body.reason) {
      context.addIssue({ code: "custom", message: "Delivered actions cannot include a Not Delivered reason", path: ["reason"] });
    }
  }),
});
const reviewSchema = z.object({
  params: z.object({ orderId }),
  body: z.object({
    decision: z.enum(["approved", "rejected"]),
    reason: z.string().trim().min(1).max(MAX_AUDIT_REASON_LENGTH),
  }),
});
const actionHistorySchema = z.object({ params: z.object({ orderId }) });
const startRouteSchema = z.object({ params: z.object({ routeId: z.string().regex(/^[a-f\d]{24}$/i) }) });
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
});
const calendarSchema = z.object({ query: z.object({ from: calendarDate, to: calendarDate }).strict() });

consumerRouter.get("/calendar", authenticate, authorizeRole("consumer"), validateRequest(calendarSchema), async (req, res) => {
  const { query } = getValidated<z.infer<typeof calendarSchema>>(req);
  sendSuccess(res, { entries: await listConsumerDeliveryCalendar(req.user!.id, query.from, query.to) });
});

consumerRouter.get("/calendar/upcoming", authenticate, authorizeRole("consumer"), async (req, res) => {
  const settings = await getActiveBusinessSettings();
  sendSuccess(res, await getConsumerUpcomingDelivery(req.user!.id, settings.lastBusinessDate));
});

riderRouter.use(authenticate, authorizeRole("rider"));
riderRouter.get("/today", async (req, res) => {
  const now = new Date();
  const deliveryWindow = await getTodayRiderDeliveryWindow(req.user!.id, now);
  if (deliveryWindow.state === "closed") await processDeliveryLockout(now, req.user!.id);
  sendSuccess(res, {
    stops: await listTodayDeliveryStops(req.user!.id, now),
    deliveryWindow,
  });
});
riderRouter.get("/today/load", async (req, res) => {
  sendSuccess(res, { products: await getTodayRiderLoadSummary(req.user!.id) });
});
riderRouter.get("/routes/today", async (req, res) => {
  sendSuccess(res, { routes: await listTodayAssignedRouteStates(req.user!.id) });
});
riderRouter.post("/routes/:routeId/start", validateRequest(startRouteSchema), async (req, res) => {
  const { params } = getValidated<z.infer<typeof startRouteSchema>>(req);
  sendSuccess(res, await startRiderRoute(params.routeId, req.user!.id));
});
riderRouter.post("/:orderId/actions", validateRequest(actionSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof actionSchema>>(req);
  const result = await submitRiderDeliveryAction(req.user!.id, params.orderId, body);
  sendSuccess(res, result, { statusCode: result.replayed ? 200 : result.action.status === "pending_review" ? 202 : 201 });
});

adminRouter.use(authenticate, authorizeRole("admin"));
adminRouter.get("/delivery-reviews", async (_req, res) => {
  sendSuccess(res, { reviews: await listPendingDeliveryReviews() });
});
adminRouter.get("/deliveries/:orderId/actions", validateRequest(actionHistorySchema), async (req, res) => {
  const { params } = getValidated<z.infer<typeof actionHistorySchema>>(req);
  sendSuccess(res, { actions: await listDeliveryActionHistory(params.orderId) });
});
adminRouter.post("/deliveries/:orderId/review", validateRequest(reviewSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof reviewSchema>>(req);
  const result = await reviewPendingDeliveryAction(params.orderId, req.user!.id, body);
  sendSuccess(res, result);
});

internalRouter.post("/delivery-lockout", authenticateOrderGenerationTrigger, async (_req, res) => {
  sendSuccess(res, await processDeliveryLockout());
});

export const riderDeliveryRoutes = riderRouter;
export const consumerDeliveryRoutes = consumerRouter;
export const adminDeliveryRoutes = adminRouter;
export const internalDeliveryRoutes = internalRouter;

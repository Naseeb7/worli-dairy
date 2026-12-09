import { Router } from "express";
import { z } from "zod";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { sendSuccess } from "../../utils/api-response";
import { MAX_AUDIT_REASON_LENGTH } from "../../utils/validation-limits";
import { getActiveBusinessSettings } from "../settings/business-calendar.service";
import { getRouteDeliveryStatus } from "./route-status.service";
import {
  createRiderRoute,
  listRiderRoutes,
  listRouteAssignmentAudits,
  listUnassignedOrders,
  reassignOpenOrder,
  replaceRouteStops,
  updateRiderRoute,
} from "./route.service";

const router = Router();
const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
});
const reason = z.string().trim().min(1).max(MAX_AUDIT_REASON_LENGTH);
const createSchema = z.object({ body: z.object({ name: z.string().trim().min(1).max(100), riderId: objectId }) });
const updateSchema = z.object({
  params: z.object({ routeId: objectId }),
  body: z.object({
    name: z.string().trim().min(1).max(100).optional(),
    riderId: objectId.optional(),
    isActive: z.boolean().optional(),
    reason: reason.optional(),
    confirmStartedRoute: z.boolean().default(false),
  }).refine((body) => body.name !== undefined || body.riderId !== undefined || body.isActive !== undefined, "At least one route field is required"),
});
const stopSchema = z.object({
  params: z.object({ routeId: objectId }),
  body: z.object({ customerIds: z.array(objectId), reason, confirmStartedRoute: z.boolean().default(false) }),
});
const auditSchema = z.object({ query: z.object({ customerId: objectId.optional(), orderId: objectId.optional() }) });
const unassignedSchema = z.object({ query: z.object({ deliveryDate: businessDate }) });
const reassignOrderSchema = z.object({
  params: z.object({ orderId: objectId }),
  body: z.object({ routeId: objectId.nullable(), stopOrder: z.number().int().positive().optional(), reason, confirmStartedRoute: z.boolean().default(false) }),
});

router.use(authenticate, authorizeRole("admin"));
router.get("/routes", async (_req, res) => sendSuccess(res, { routes: await listRiderRoutes() }));
router.get("/routes/delivery-status", async (_req, res) => sendSuccess(res, await getRouteDeliveryStatus()));
router.post("/routes", validateRequest(createSchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof createSchema>>(req);
  sendSuccess(res, await createRiderRoute(body.name, body.riderId), { statusCode: 201 });
});
router.patch("/routes/:routeId", validateRequest(updateSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof updateSchema>>(req);
  const settings = await getActiveBusinessSettings();
  sendSuccess(res, await updateRiderRoute(params.routeId, body, req.user!.id, settings.lastBusinessDate));
});
router.put("/routes/:routeId/stops", validateRequest(stopSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof stopSchema>>(req);
  sendSuccess(res, await replaceRouteStops(params.routeId, body.customerIds, req.user!.id, body.reason, body.confirmStartedRoute));
});
router.get("/route-assignment-audits", validateRequest(auditSchema), async (req, res) => {
  const { query } = getValidated<z.infer<typeof auditSchema>>(req);
  sendSuccess(res, { audits: await listRouteAssignmentAudits(query) });
});
router.get("/orders/unassigned", validateRequest(unassignedSchema), async (req, res) => {
  const { query } = getValidated<z.infer<typeof unassignedSchema>>(req);
  sendSuccess(res, { orders: await listUnassignedOrders(query.deliveryDate) });
});
router.post("/orders/:orderId/reassign", validateRequest(reassignOrderSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof reassignOrderSchema>>(req);
  sendSuccess(res, await reassignOpenOrder(params.orderId, body.routeId, body.stopOrder, req.user!.id, body.reason, body.confirmStartedRoute));
});

export default router;

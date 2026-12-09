import { Router } from "express";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { User } from "./user.model";
import { sendSuccess } from "../../utils/api-response";
import { z } from "zod";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { assignConsumerToRider } from "../routes/route.service";
import { MAX_AUDIT_REASON_LENGTH } from "../../utils/validation-limits";
import { getConsumerDeliveryInstructions, updateConsumerDeliveryInstructions } from "./user.service";
import { createAdminRider, getAdminCustomer, listAdminCustomers } from "./admin-customer.service";

const router = Router();
const deliveryInstructionsSchema = z.object({ body: z.object({
  deliveryInstructions: z.string().trim().max(1000).nullable(),
}).strict() });
router.patch("/me/delivery-instructions", authenticate, authorizeRole("consumer"), validateRequest(deliveryInstructionsSchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof deliveryInstructionsSchema>>(req);
  sendSuccess(res, await updateConsumerDeliveryInstructions(req.user!.id, body.deliveryInstructions));
});
router.get("/me/delivery-instructions", authenticate, authorizeRole("consumer"), async (req, res) => {
  sendSuccess(res, await getConsumerDeliveryInstructions(req.user!.id));
});
router.get("/", authenticate, authorizeRole("admin"), async (_req, res) => {
  const users = await User.find().select("name phone role isActive assignedRiderId assignedRouteId routeStopOrder createdAt updatedAt").sort({ name: 1 }).lean();
  sendSuccess(res, users);
});

const adminRouter = Router();
const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const riderSchema = z.object({ body: z.object({
  name: z.string().trim().min(1).max(100),
  phone: z.string().trim().transform((value) => value.replace(/\D/g, "")).refine((value) => /^\d{10,15}$/.test(value), "Enter a valid phone number"),
}).strict() });
const customerDetailsSchema = z.object({ params: z.object({ customerId: objectId }) });
const assignmentSchema = z.object({
  params: z.object({ userId: z.string().regex(/^[a-f\d]{24}$/i) }),
  body: z.object({
    riderId: z.string().regex(/^[a-f\d]{24}$/i).nullable(),
    reason: z.string().trim().min(1).max(MAX_AUDIT_REASON_LENGTH),
    confirmStartedRoute: z.boolean().default(false),
  }),
});
adminRouter.get("/customers", authenticate, authorizeRole("admin"), async (_req, res) => {
  sendSuccess(res, { customers: await listAdminCustomers() });
});
adminRouter.get("/customers/:customerId", authenticate, authorizeRole("admin"), validateRequest(customerDetailsSchema), async (req, res) => {
  const { params } = getValidated<z.infer<typeof customerDetailsSchema>>(req);
  sendSuccess(res, await getAdminCustomer(params.customerId));
});
adminRouter.post("/riders", authenticate, authorizeRole("admin"), validateRequest(riderSchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof riderSchema>>(req);
  sendSuccess(res, await createAdminRider(body.name, body.phone), { statusCode: 201 });
});
adminRouter.patch("/users/:userId/rider", authenticate, authorizeRole("admin"), validateRequest(assignmentSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof assignmentSchema>>(req);
  sendSuccess(res, await assignConsumerToRider(params.userId, body.riderId, req.user!.id, body.reason, body.confirmStartedRoute));
});

export default router;
export { adminRouter as adminUserRoutes };

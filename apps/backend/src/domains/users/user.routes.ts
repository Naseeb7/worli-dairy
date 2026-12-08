import { Router } from "express";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { User } from "./user.model";
import { sendSuccess } from "../../utils/api-response";
import { z } from "zod";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { assignConsumerToRider } from "../routes/route.service";
import { MAX_AUDIT_REASON_LENGTH } from "../../utils/validation-limits";
import { updateConsumerDeliveryInstructions } from "./user.service";

const router = Router();
const deliveryInstructionsSchema = z.object({ body: z.object({
  deliveryInstructions: z.string().trim().max(1000).nullable(),
}).strict() });
router.patch("/me/delivery-instructions", authenticate, authorizeRole("consumer"), validateRequest(deliveryInstructionsSchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof deliveryInstructionsSchema>>(req);
  sendSuccess(res, await updateConsumerDeliveryInstructions(req.user!.id, body.deliveryInstructions));
});
router.get("/", authenticate, authorizeRole("admin"), async (_req, res) => {
  const users = await User.find().select("name phone role isActive assignedRiderId assignedRouteId routeStopOrder createdAt updatedAt").sort({ name: 1 }).lean();
  sendSuccess(res, users);
});

const adminRouter = Router();
const assignmentSchema = z.object({
  params: z.object({ userId: z.string().regex(/^[a-f\d]{24}$/i) }),
  body: z.object({
    riderId: z.string().regex(/^[a-f\d]{24}$/i).nullable(),
    reason: z.string().trim().min(1).max(MAX_AUDIT_REASON_LENGTH),
    confirmStartedRoute: z.boolean().default(false),
  }),
});
adminRouter.patch("/users/:userId/rider", authenticate, authorizeRole("admin"), validateRequest(assignmentSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof assignmentSchema>>(req);
  sendSuccess(res, await assignConsumerToRider(params.userId, body.riderId, req.user!.id, body.reason, body.confirmStartedRoute));
});

export default router;
export { adminRouter as adminUserRoutes };

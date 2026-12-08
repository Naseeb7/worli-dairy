import { Router } from "express";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { User } from "./user.model";
import { sendSuccess } from "../../utils/api-response";
import { z } from "zod";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { assignRiderToConsumer } from "./user.service";

const router = Router();
router.get("/", authenticate, authorizeRole("admin"), async (_req, res) => {
  const users = await User.find().select("name phone role isActive assignedRiderId createdAt updatedAt").sort({ name: 1 }).lean();
  sendSuccess(res, users);
});

const adminRouter = Router();
const assignmentSchema = z.object({
  params: z.object({ userId: z.string().regex(/^[a-f\d]{24}$/i) }),
  body: z.object({ riderId: z.string().regex(/^[a-f\d]{24}$/i).nullable() }),
});
adminRouter.patch("/users/:userId/rider", authenticate, authorizeRole("admin"), validateRequest(assignmentSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof assignmentSchema>>(req);
  sendSuccess(res, await assignRiderToConsumer(params.userId, body.riderId));
});

export default router;
export { adminRouter as adminUserRoutes };

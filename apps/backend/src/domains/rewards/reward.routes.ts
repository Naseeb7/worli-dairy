import { Router } from "express";
import { z } from "zod";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { sendSuccess } from "../../utils/api-response";
import { getAdminRewardConfiguration, getConsumerRewardSummary, updateAdminRewardConfiguration } from "./reward.service";

const router = Router();
export const adminRewardRoutes = Router();
const rewardConfigurationSchema = z.object({ body: z.object({
  milestones: z.array(z.object({
    deliveryCount: z.union([z.literal(7), z.literal(30), z.literal(90)]),
    rewardType: z.literal("wallet_credit"),
    valuePaise: z.number().int().positive().safe().optional(),
    enabled: z.boolean(),
  }).strict()).length(3).refine((milestones) => milestones.map((item) => item.deliveryCount).sort((a, b) => a - b).join(",") === "7,30,90", {
    message: "Configuration must include unique 7, 30 and 90 day milestones",
  }),
}).strict() });

router.get("/me", authenticate, authorizeRole("consumer"), async (req, res) => {
  sendSuccess(res, await getConsumerRewardSummary(req.user!.id));
});

adminRewardRoutes.get("/configuration", authenticate, authorizeRole("admin"), async (_req, res) => {
  sendSuccess(res, await getAdminRewardConfiguration());
});
adminRewardRoutes.put("/configuration", authenticate, authorizeRole("admin"), validateRequest(rewardConfigurationSchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof rewardConfigurationSchema>>(req);
  sendSuccess(res, await updateAdminRewardConfiguration(body.milestones, req.user!.id));
});

export default router;

import { Router } from "express";
import { z } from "zod";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { sendSuccess } from "../../utils/api-response";
import { createConsumerAddOn, listConsumerAddOns } from "./add-on.service";

const router = Router();
const createSchema = z.object({ body: z.object({
  productId: z.string().regex(/^[a-f\d]{24}$/i),
  quantity: z.number().int().positive().safe(),
  idempotencyKey: z.string().trim().min(1).max(128),
}).strict() });

router.use(authenticate, authorizeRole("consumer"));
router.get("/", async (req, res) => sendSuccess(res, { addOns: await listConsumerAddOns(req.user!.id) }));
router.post("/", validateRequest(createSchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof createSchema>>(req);
  const addOn = await createConsumerAddOn(req.user!.id, body);
  sendSuccess(res, addOn, { statusCode: addOn.replayed ? 200 : 201 });
});

export default router;

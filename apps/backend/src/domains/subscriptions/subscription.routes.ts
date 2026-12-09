import { Router } from "express";
import { z } from "zod";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { sendSuccess } from "../../utils/api-response";
import {
  cancelSubscription, changeSubscription, createSubscription, getSubscription,
  listSubscriptions, pauseSubscription, previewCancellationDate, resumeSubscription, skipDelivery,
  pauseInputSchema, resumeInputSchema, skipInputSchema,
  subscriptionCreateSchema, subscriptionPatchSchema,
} from "./subscription.service";

const router = Router();
const idParams = z.object({ params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) }) });
const updateSchema = z.object({ params: idParams.shape.params, body: subscriptionPatchSchema });
const pauseSchema = z.object({ params: idParams.shape.params, body: pauseInputSchema });
const resumeSchema = z.object({ params: idParams.shape.params, body: resumeInputSchema });
const skipSchema = z.object({ params: idParams.shape.params, body: skipInputSchema });
router.use(authenticate, authorizeRole("consumer"));
router.post("/", validateRequest(z.object({ body: subscriptionCreateSchema })), async (req, res) => {
  const { body } = getValidated<{ body: z.infer<typeof subscriptionCreateSchema> }>(req);
  sendSuccess(res, await createSubscription(req.user!.id, body), { statusCode: 201 });
});
router.get("/", async (req, res) => sendSuccess(res, await listSubscriptions(req.user!.id)));
router.get("/:id/cancellation-preview", validateRequest(idParams), async (req, res) => {
  const { params } = getValidated<z.infer<typeof idParams>>(req);
  sendSuccess(res, await previewCancellationDate(req.user!.id, params.id));
});
router.get("/:id", validateRequest(idParams), async (req, res) => {
  const { params } = getValidated<z.infer<typeof idParams>>(req);
  sendSuccess(res, await getSubscription(req.user!.id, params.id));
});
router.patch("/:id", validateRequest(updateSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof updateSchema>>(req);
  sendSuccess(res, await changeSubscription(req.user!.id, params.id, body));
});
router.post("/:id/pause", validateRequest(pauseSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof pauseSchema>>(req);
  sendSuccess(res, await pauseSubscription(req.user!.id, params.id, body));
});
router.post("/:id/resume", validateRequest(resumeSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof resumeSchema>>(req);
  sendSuccess(res, await resumeSubscription(req.user!.id, params.id, body));
});
router.post("/:id/skip", validateRequest(skipSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof skipSchema>>(req);
  sendSuccess(res, await skipDelivery(req.user!.id, params.id, body.date));
});
router.post("/:id/cancel", validateRequest(idParams), async (req, res) => {
  const { params } = getValidated<z.infer<typeof idParams>>(req);
  sendSuccess(res, await cancelSubscription(req.user!.id, params.id));
});
export default router;

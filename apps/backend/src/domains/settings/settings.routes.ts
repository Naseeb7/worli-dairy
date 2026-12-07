import { Router } from "express";
import { z } from "zod";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { sendSuccess } from "../../utils/api-response";
import { getSettings, patchSettings } from "./settings.service";

const router = Router();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const patchSchema = z.object({ body: z.object({ subscriptionCutoff: time.optional(), riderLockout: time.optional(), timezone: z.string().trim().min(1).optional() }).refine((value) => Object.keys(value).length > 0, "At least one setting is required") });
router.get("/", authenticate, authorizeRole("admin"), async (_req, res) => sendSuccess(res, await getSettings()));
router.patch("/", authenticate, authorizeRole("admin"), validateRequest(patchSchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof patchSchema>>(req);
  sendSuccess(res, await patchSettings(body));
});
export default router;


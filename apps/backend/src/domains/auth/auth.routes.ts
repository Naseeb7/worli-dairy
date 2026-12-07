import { Router } from "express";
import { z } from "zod";
import { requestOtp, verifyOtp, getCurrentUser } from "./auth.service";
import { authenticate } from "../../middleware/authenticate";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { sendSuccess } from "../../utils/api-response";

const router = Router();
const phoneSchema = z.string().trim().transform((value) => value.replace(/\D/g, "")).refine((value) => /^\d{10,15}$/.test(value), "Enter a valid phone number");
const requestSchema = z.object({ body: z.object({ phone: phoneSchema }) });
const verifySchema = z.object({ body: z.object({ phone: phoneSchema, otp: z.string().length(6) }) });
router.post("/request-otp", validateRequest(requestSchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof requestSchema>>(req);
  sendSuccess(res, await requestOtp(body.phone));
});
router.post("/verify-otp", validateRequest(verifySchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof verifySchema>>(req);
  sendSuccess(res, await verifyOtp(body.phone, body.otp));
});
router.get("/me", authenticate, async (req, res) => {
  sendSuccess(res, await getCurrentUser(req.user!.id));
});
export default router;


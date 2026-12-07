import { Router } from "express";
import { z } from "zod";
import { requestOtp, verifyOtp, getCurrentUser } from "./auth.service";
import { authenticate } from "../../middleware/authenticate";
import { getValidated, validateRequest } from "../../middleware/validate-request";

const router = Router();
const phoneSchema = z.string().trim().transform((value) => value.replace(/\D/g, "")).refine((value) => /^\d{10,15}$/.test(value), "Enter a valid phone number");
const requestSchema = z.object({ body: z.object({ phone: phoneSchema }) });
const verifySchema = z.object({ body: z.object({ phone: phoneSchema, otp: z.string().length(6) }) });
router.post("/request-otp", validateRequest(requestSchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof requestSchema>>(req);
  res.status(200).json({ success: true, data: await requestOtp(body.phone) });
});
router.post("/verify-otp", validateRequest(verifySchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof verifySchema>>(req);
  res.status(200).json({ success: true, data: await verifyOtp(body.phone, body.otp) });
});
router.get("/me", authenticate, async (req, res) => {
  res.json({ success: true, data: await getCurrentUser(req.user!.id) });
});
export default router;

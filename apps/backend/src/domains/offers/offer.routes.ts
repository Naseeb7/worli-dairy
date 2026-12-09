import { Router } from "express";
import { z } from "zod";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { sendSuccess } from "../../utils/api-response";
import {
  createOffer,
  getCustomerOfferUsage,
  getOffer,
  getOfferUsageReport,
  listOffers,
  listEligibleConsumerOffers,
  offerIdSchema,
  offerInput,
  offerListQuery,
  offerPatch,
  offerUserParamsSchema,
  updateOffer,
} from "./offer.service";

const router = Router();
export const consumerOfferRoutes = Router();
const consumerQuerySchema = z.object({ query: z.object({
  transactionType: z.enum(["order", "recharge"]),
  transactionAmountPaise: z.coerce.number().int().positive().safe().optional(),
}).strict().superRefine((query, context) => {
  if (query.transactionType === "recharge" && query.transactionAmountPaise === undefined) {
    context.addIssue({ code: "custom", path: ["transactionAmountPaise"], message: "Recharge preview requires the requested amount" });
  }
  if (query.transactionType === "order" && query.transactionAmountPaise !== undefined) {
    context.addIssue({ code: "custom", path: ["transactionAmountPaise"], message: "Order amount is loaded from the server-generated order" });
  }
}) });
consumerOfferRoutes.get("/eligible", authenticate, authorizeRole("consumer"), validateRequest(consumerQuerySchema), async (req, res) => {
  const { query } = getValidated<z.infer<typeof consumerQuerySchema>>(req);
  sendSuccess(res, { offers: await listEligibleConsumerOffers(req.user!.id, query.transactionType, query.transactionAmountPaise) });
});
const listSchema = z.object({ query: offerListQuery });
const createSchema = z.object({ body: offerInput });
const paramsSchema = z.object({ params: z.object({ offerId: offerIdSchema }) });
const updateSchema = z.object({ params: paramsSchema.shape.params, body: offerPatch });
const customerUsageSchema = z.object({ params: offerUserParamsSchema });

router.use(authenticate, authorizeRole("admin"));
router.get("/", validateRequest(listSchema), async (req, res) => {
  const { query } = getValidated<z.infer<typeof listSchema>>(req);
  sendSuccess(res, { offers: await listOffers(query) });
});
router.post("/", validateRequest(createSchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof createSchema>>(req);
  sendSuccess(res, await createOffer(body, req.user!.id), { statusCode: 201 });
});
router.get("/:offerId/usage/:userId", validateRequest(customerUsageSchema), async (req, res) => {
  const { params } = getValidated<z.infer<typeof customerUsageSchema>>(req);
  sendSuccess(res, await getCustomerOfferUsage(params.offerId, params.userId));
});
router.get("/:offerId/usage", validateRequest(paramsSchema), async (req, res) => {
  const { params } = getValidated<z.infer<typeof paramsSchema>>(req);
  sendSuccess(res, await getOfferUsageReport(params.offerId));
});
router.get("/:offerId", validateRequest(paramsSchema), async (req, res) => {
  const { params } = getValidated<z.infer<typeof paramsSchema>>(req);
  sendSuccess(res, await getOffer(params.offerId));
});
router.patch("/:offerId", validateRequest(updateSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof updateSchema>>(req);
  sendSuccess(res, await updateOffer(params.offerId, body, req.user!.id));
});

export default router;

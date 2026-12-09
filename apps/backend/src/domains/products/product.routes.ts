import { Router } from "express";
import { z } from "zod";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { sendSuccess } from "../../utils/api-response";
import { createProduct, findProduct, listAdminProducts, listProducts, productInput, productPatch, updateProduct } from "./product.service";

const router = Router();
const idSchema = z.object({ params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) }) });
const createSchema = z.object({ body: productInput });
const updateSchema = z.object({ params: idSchema.shape.params, body: productPatch });
const adminProductRouter = Router();
adminProductRouter.get("/", authenticate, authorizeRole("admin"), async (_req, res) => {
  sendSuccess(res, await listAdminProducts());
});

router.get("/", async (_req, res) => sendSuccess(res, await listProducts()));
router.get("/:id", validateRequest(idSchema), async (req, res) => {
  const { params } = getValidated<z.infer<typeof idSchema>>(req);
  sendSuccess(res, await findProduct(params.id));
});
router.post("/", authenticate, authorizeRole("admin"), validateRequest(createSchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof createSchema>>(req);
  sendSuccess(res, await createProduct(body), { statusCode: 201 });
});
router.patch("/:id", authenticate, authorizeRole("admin"), validateRequest(updateSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof updateSchema>>(req);
  sendSuccess(res, await updateProduct(params.id, body));
});
export default router;
export { adminProductRouter as adminProductRoutes };


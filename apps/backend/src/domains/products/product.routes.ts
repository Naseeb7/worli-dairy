import { Router } from "express";
import { z } from "zod";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { getValidated, validateRequest } from "../../middleware/validate-request";
import { createProduct, findProduct, listProducts, productInput, productPatch, updateProduct } from "./product.service";

const router = Router();
const idSchema = z.object({ params: z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) }) });
const createSchema = z.object({ body: productInput });
const updateSchema = z.object({ params: idSchema.shape.params, body: productPatch });
router.get("/", async (_req, res) => res.json({ success: true, data: await listProducts() }));
router.get("/:id", validateRequest(idSchema), async (req, res) => {
  const { params } = getValidated<z.infer<typeof idSchema>>(req); res.json({ success: true, data: await findProduct(params.id) });
});
router.post("/", authenticate, authorizeRole("admin"), validateRequest(createSchema), async (req, res) => {
  const { body } = getValidated<z.infer<typeof createSchema>>(req); res.status(201).json({ success: true, data: await createProduct(body) });
});
router.patch("/:id", authenticate, authorizeRole("admin"), validateRequest(updateSchema), async (req, res) => {
  const { params, body } = getValidated<z.infer<typeof updateSchema>>(req); res.json({ success: true, data: await updateProduct(params.id, body) });
});
export default router;
